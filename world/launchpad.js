'use strict';
// The server side of the coin launcher. A launcher signs a free message, uploads the coin's image and details, then their
// own wallet launches it on Raydium LaunchLab or pump.fun. The launch is read from the chain before the coin is listed.
// The server holds no keys and never signs or sends a launch.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { PublicKey } = require('@solana/web3.js');
const { call, rpcFor } = require('./chain-holders');
const { cleanLink } = require('./link');

const PROGRAMS = { mainnet: 'LanMV9sAd7wArD4vJFi2qDdfnVhFxYSUg6eADduJ3uj', devnet: 'DRay6fNdQ5J82H7xV6uq2aV3mNrUZ1J4PgSKsWgptcm6' };
// Raydium's own platform accounts. Used until the site has its own (PLATFORM_ID or DEVNET_PLATFORM_ID).
const RAYDIUM_PLATFORM = { mainnet: '4Bu96XjU84XjPDSpveTVf6LYGCkfW5FK7SNkREWcEfV4', devnet: '2Jx4KTDrVSdWNazuGpcA8n3ZLTRGGBDxAWhuKe2Xcj2a' };
const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';           // the same on both networks
const PUMP_FEES = 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ';
const PUMP_CREATE = Buffer.from([214, 144, 76, 236, 95, 139, 49, 180]);   // create_v2
const PUMP_SPLIT = Buffer.from([111, 251, 49, 6, 78, 78, 106, 18]);       // update_fee_shares_v2
const NATIVE_MINT = 'So11111111111111111111111111111111111111112';
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{60,100}$/;
const SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const SESSION_MS = 15 * 60000;
const MAX_GIF = 400 * 1024;
const MAX_IMAGE = 400 * 1024, MAX_UPLOADS = 5000;
const RPC_METHODS = new Set(['getLatestBlockhash', 'getBlockHeight', 'getAccountInfo', 'getMultipleAccounts', 'getBalance', 'getSlot',
  'simulateTransaction', 'sendTransaction', 'getSignatureStatuses', 'getTransaction', 'getGenesisHash', 'getFeeForMessage',
  'getMinimumBalanceForRentExemption', 'getRecentPrioritizationFees', 'getTokenAccountBalance', 'getTokenAccountsByOwner', 'getEpochInfo', 'getVersion']);
// Names an open launchpad will not list. Add more with BLOCKED_WORDS (comma separated).
const BLOCKED = ['nigg', 'faggot', 'hitler', 'nazi'];

const fail = (status, message) => Object.assign(new Error(message), { status });

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58decode(str) {
  let n = 0n;
  for (const ch of str) { const i = ALPHABET.indexOf(ch); if (i < 0) throw new Error('Not base58'); n = n * 58n + BigInt(i); }
  let hex = n.toString(16); if (hex.length % 2) hex = '0' + hex;
  let zeros = 0; while (zeros < str.length && str[zeros] === '1') zeros++;
  return Buffer.concat([Buffer.alloc(zeros), n === 0n ? Buffer.alloc(0) : Buffer.from(hex, 'hex')]);
}

const poolFor = (mint, program) => PublicKey.findProgramAddressSync(
  [Buffer.from('pool'), new PublicKey(mint).toBuffer(), new PublicKey(NATIVE_MINT).toBuffer()], new PublicKey(program))[0].toBase58();

const curveFor = (mint) => PublicKey.findProgramAddressSync([Buffer.from('bonding-curve'), new PublicKey(mint).toBuffer()], new PublicKey(PUMP))[0].toBase58();

// The creator written into a pump.fun create instruction, after the coin's name, ticker and details address.
function pumpCreator(data) {
  let at = 8;
  for (let i = 0; i < 3 && at + 4 <= data.length; i++) at += 4 + data.readUInt32LE(at);
  return at + 32 <= data.length ? new PublicKey(data.subarray(at, at + 32)).toBase58() : '';
}

// The site owner's share of a pump.fun coin's creator fees, in basis points of those fees (100 is 1%, never over 10%).
// pump.fun has no platform fee, so without PLATFORM_WALLET there is nothing to share with and pump.fun stays off.
function pumpShare(env) {
  const wallet = String(env.PLATFORM_WALLET || '').trim(), raw = String(env.PUMP_PLATFORM_BPS || '').trim();
  if (!ADDRESS.test(wallet)) return null;
  return { wallet, bps: Math.max(1, Math.min(1000, /^\d+$/.test(raw) ? Number(raw) : 100)) };
}

function signedBy(wallet, message, signature) {
  try {
    const key = crypto.createPublicKey({ key: Buffer.concat([SPKI, new PublicKey(wallet).toBuffer()]), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.from(message, 'utf8'), key, Buffer.from(String(signature), 'base64'));
  } catch (e) { return false; }
}

const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
function link(v) {
  const t = text(v, 150);
  if (!t) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(t) ? t : 'https://' + t);
    if (u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.')) return u.href;
  } catch (e) { /* refused below */ }
  throw fail(400, 'Links must be web addresses starting with https://.');
}

// A square PNG as a data URL, 64 to 1024 pixels a side.
function readImage(dataUrl) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  const png = m && Buffer.from(m[1], 'base64');
  if (!png || png.length < 33 || png.length > MAX_IMAGE || png.readUInt32BE(0) !== 0x89504e47 || png.toString('latin1', 12, 16) !== 'IHDR') throw fail(400, 'Choose an image.');
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
  if (w !== h || w < 64 || w > 1024) throw fail(400, 'The image must be square, 64 to 1024 pixels.');
  return png;
}

// onListed(coin) adds the coin to the site. room() says whether there is space for one more.
function createLaunchpad({ env, dataDir, siteName, room, listed, onListed }) {
  const cluster = env.LAUNCH_CLUSTER === 'mainnet' ? 'mainnet' : 'devnet';   // never follows CLUSTER, so real SOL is opt-in
  const off = env.LAUNCH === 'off';
  const platformId = String((cluster === 'mainnet' ? env.PLATFORM_ID : env.DEVNET_PLATFORM_ID) || '').trim() || RAYDIUM_PLATFORM[cluster];
  if (!ADDRESS.test(platformId)) throw new Error('The LaunchLab platform ID is not a Solana address');
  const privateRpc = String((cluster === 'mainnet' ? env.RPC_URL : env.DEVNET_RPC_URL) || '').trim();
  const pump = pumpShare(env);
  const metaDir = path.join(dataDir, 'meta'), imageDir = path.join(dataDir, 'images');
  const blocked = BLOCKED.concat(String(env.BLOCKED_WORDS || '').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean));
  const bad = (s) => { const flat = s.toLowerCase().replace(/[^a-z0-9]/g, ''); return blocked.some((w) => flat.includes(w)); };
  const challenges = new Map(), sessions = new Map(), hits = new Map();

  function limit(key, max) {
    const now = Date.now(), recent = (hits.get(key) || []).filter((t) => now - t < 3600000);
    if (recent.length >= max) throw fail(429, 'Too many tries. Wait a while and try again.');
    recent.push(now); hits.set(key, recent);
  }
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of challenges) if (v.expires < now) challenges.delete(k);
    for (const [k, v] of sessions) if (v.until < now) sessions.delete(k);
    for (const [k, v] of hits) if (!v.some((t) => now - t < 3600000)) hits.delete(k);
  }, 60000).unref();

  const info = () => ({
    open: !off && (cluster !== 'mainnet' || !!privateRpc), cluster, pump, program: PROGRAMS[cluster], platformId,
    devnetProxy: cluster === 'devnet' && !!privateRpc, maxBuy: cluster === 'mainnet' ? 10 : 5
  });
  function mustBeOpen() {
    if (!info().open) throw fail(503, off ? 'Launching is turned off.' : 'Launching on mainnet needs RPC_URL.');
    if (!room()) throw fail(409, 'The site is full. No more coins can be launched right now.');
  }

  function challenge(body, ip) {
    mustBeOpen(); limit('challenge:' + ip, 40);
    const wallet = text(body.wallet, 60);
    if (!ADDRESS.test(wallet)) throw fail(400, 'That wallet address looks wrong.');
    if (challenges.size > 5000) throw fail(503, 'Busy. Try again in a minute.');
    const nonce = crypto.randomBytes(16).toString('hex'), expires = Date.now() + 5 * 60000;
    const message = `${siteName}: coin launch\nSign to show this wallet is yours. This sends no transaction and costs nothing.\nWallet: ${wallet}\nNonce: ${nonce}\nExpires: ${new Date(expires).toISOString()}`;
    challenges.set(nonce, { wallet, expires, message });
    return { nonce, message };
  }

  function session(body) {
    mustBeOpen();
    const c = challenges.get(text(body.nonce, 40));
    challenges.delete(text(body.nonce, 40));   // good for one try
    if (!c || c.expires < Date.now() || c.wallet !== body.wallet || !signedBy(c.wallet, c.message, body.signature)) throw fail(401, 'The signature did not check out. Try again.');
    const token = crypto.randomBytes(24).toString('hex');
    sessions.set(token, { wallet: c.wallet, until: Date.now() + SESSION_MS, pending: null });
    return { token };
  }

  function sessionFor(token) {
    const s = sessions.get(String(token || ''));
    if (!s || s.until < Date.now()) throw fail(401, 'Your launch session ran out. Start again.');
    return s;
  }

  // An animated GIF for the middle of the coin. Only this site plays it; the picture everywhere else stays still.
  function readGif(dataUrl) {
    if (!dataUrl) return null;
    const m = /^data:image\/gif;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
    const gif = m && Buffer.from(m[1], 'base64');
    if (!gif || gif.length < 20 || gif.length > MAX_GIF || !/^GIF8[79]a$/.test(gif.toString('latin1', 0, 6))) throw fail(400, 'The animation must be a GIF of 400 KB or less.');
    if (gif.readUInt16LE(6) > 512 || gif.readUInt16LE(8) > 512 || !gif.readUInt16LE(6) || !gif.readUInt16LE(8)) throw fail(400, 'The animation must be 512 pixels wide or smaller.');
    return gif;
  }

  function metadata(body, token, ip, base) {
    mustBeOpen();
    const s = sessionFor(token);
    limit('upload:' + ip, 20); limit('upload-wallet:' + s.wallet, 10);
    const name = text(body.name, 32), symbol = text(body.symbol, 10), description = text(body.description, 500);
    if (!name) throw fail(400, 'Give the coin a name.');
    if (!/^[A-Za-z0-9$._-]{1,10}$/.test(symbol)) throw fail(400, 'The ticker must be 1 to 10 letters or digits.');
    if (bad(name) || bad(symbol) || bad(description)) throw fail(400, 'That name, ticker or description is not allowed here.');
    const website = link(body.website), twitter = link(body.twitter), png = readImage(body.image), gif = readGif(body.anim);
    fs.mkdirSync(metaDir, { recursive: true }); fs.mkdirSync(imageDir, { recursive: true });
    if (fs.readdirSync(metaDir).length >= MAX_UPLOADS) throw fail(503, 'No room for more uploads.');
    const id = crypto.randomBytes(8).toString('hex'), image = `/images/${id}.png`, uri = `${base}/metadata/${id}.json`;
    fs.writeFileSync(path.join(imageDir, id + '.png'), png);
    if (gif) fs.writeFileSync(path.join(imageDir, id + '.gif'), gif);
    const doc = Object.assign({ name, symbol, description, image: base + image, external_url: base }, website && { website }, twitter && { twitter });
    fs.writeFileSync(path.join(metaDir, id + '.json'), JSON.stringify(doc, null, 2));
    s.pending = { id, name, symbol, description, image, uri, anim: gif ? `/images/${id}.gif` : undefined };
    s.until = Date.now() + SESSION_MS;
    return { id, uri };
  }

  async function readTx(signature) {
    const { url } = rpcFor(env, cluster);
    let tx = null;
    for (let i = 0; i < 8 && !tx; i++) {
      if (i) await new Promise((ok) => setTimeout(ok, Number(env.LAUNCH_RETRY_MS) || 2000));
      try { tx = await call(url, 'getTransaction', [signature, { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }]); } catch (e) { /* ask again */ }
    }
    if (!tx) throw fail(422, `Could not find that launch on ${cluster} yet. Press "List my coin" again in a few seconds.`);
    if (tx.meta && tx.meta.err) throw fail(422, 'That transaction failed, so there is nothing to list.');
    const msg = tx.transaction.message, loaded = (tx.meta && tx.meta.loadedAddresses) || {};
    const keys = msg.accountKeys.concat(loaded.writable || [], loaded.readonly || []);
    // One program's instructions, with their data decoded.
    const of = (program) => msg.instructions.filter((ix) => keys[ix.programIdIndex] === program)
      .map((ix) => ({ accounts: (ix.accounts || []).map((i) => keys[i]), data: b58decode(ix.data) }));
    return { keys, signers: keys.slice(0, msg.header.numRequiredSignatures), of };
  }

  // Reads the launch from the chain. It must have succeeded, been paid for by this wallet, and created this coin on this
  // True when a transaction gave this coin exactly this creator fee split: the launcher keeps the rest, the site gets its share.
  function splits(tx, mint, wallet) {
    const one = (address, bps) => { const b = Buffer.alloc(34); new PublicKey(address).toBuffer().copy(b); b.writeUInt16LE(bps, 32); return b; };
    const want = Buffer.concat([PUMP_SPLIT, Buffer.from([2, 0, 0, 0]), one(wallet, 10000 - pump.bps), one(pump.wallet, pump.bps)]);
    return tx.signers[0] === wallet && tx.of(PUMP_FEES).some((ix) => ix.accounts[4] === mint && ix.data.equals(want));
  }

  // Reads the launch from the chain. It must have succeeded, been paid for by this wallet, and created this coin, on this
  // site's LaunchLab platform or on pump.fun with the site's fee share. Returns where, and whether the fees are split.
  async function verify(signature, mint, wallet, uri, splitSignature) {
    const tx = await readTx(signature), program = PROGRAMS[cluster];
    if (tx.signers[0] !== wallet || !tx.signers.includes(mint)) throw fail(422, 'That is not a launch of this coin by your wallet.');
    const details = (ix) => ix.data.includes(Buffer.from(uri, 'utf8'));
    const created = tx.of(PUMP).filter((ix) => ix.data.subarray(0, 8).equals(PUMP_CREATE) && ix.accounts[0] === mint);
    if (created.length && tx.keys.includes(curveFor(mint))) {
      if (!pump) throw fail(422, 'pump.fun launches are not set up on this site.');
      if (!created.some(details)) throw fail(422, 'That launch used different coin details.');
      if (!created.some((ix) => pumpCreator(ix.data) === wallet)) throw fail(422, 'Your wallet is not the creator of that coin.');
      if (pump.wallet === wallet) return { venue: 'pump', split: false };
      if (!splits(tx, mint, wallet) && !(SIGNATURE.test(splitSignature) && splits(await readTx(splitSignature), mint, wallet))) {
        throw fail(422, "That launch does not have the site's creator fee share yet.");
      }
      return { venue: 'pump', split: true };
    }
    const ours = tx.of(program);
    if (!ours.length || !tx.keys.includes(platformId) || !tx.keys.includes(poolFor(mint, program))) throw fail(422, 'That is not a launch from this site.');
    if (!ours.some(details)) throw fail(422, 'That launch used different coin details.');
    return { venue: 'launchlab', split: false };
  }

  async function launched(body, token, ip) {
    const s = sessionFor(token);
    limit('list:' + ip, 40);
    const mint = text(body.mint, 60), signature = text(body.signature, 120), p = s.pending;
    if (!ADDRESS.test(mint) || !SIGNATURE.test(signature)) throw fail(400, 'That is not a coin address and transaction signature.');
    if (!p) throw fail(400, 'There is no coin waiting to be listed.');
    if (listed(mint)) return { ok: true, ca: mint };
    const found = await verify(signature, mint, s.wallet, p.uri, text(body.splitSignature, 120));
    if (!listed(mint)) {
      if (!room()) throw fail(409, 'Your coin was created, but the site is full. Ask the site owner to add it.');
      onListed({ ca: mint, cluster, venue: found.venue, split: found.split, url: body.target === 'custom' ? cleanLink(body.url) : undefined, target: body.target === 'custom' ? (cleanLink(body.url) ? 'custom' : 'page') : ['page', 'pump', 'dex', 'gmgn', 'jup'].includes(body.target) && (cluster === 'mainnet' && (body.target !== 'pump' || found.venue === 'pump') || body.target === 'page') ? body.target : 'page', name: p.name, symbol: p.symbol, description: p.description, image: p.image, logo: body.logo === true, anim: body.logo === true ? p.anim : undefined, theme: Number.isInteger(body.theme) && body.theme >= 0 && body.theme < 64 ? body.theme : undefined, emblem: ['bolt', 'star', 'crown', 'diamond', 'moon', 'flame'].includes(body.emblem) ? body.emblem : undefined, meta: p.id, creator: s.wallet });
    }
    s.pending = null;
    return { ok: true, ca: mint };
  }

  // Passes a few RPC calls on to the private RPC, so its address never reaches the browser.
  async function proxy(which, body, ip, owner) {
    // The public may use the launcher's network. The site owner may use either, to manage the platform account.
    const rpc = which === cluster ? privateRpc : owner ? String((which === 'mainnet' ? env.RPC_URL : env.DEVNET_RPC_URL) || '').trim() : '';
    if (!rpc || (off && !owner)) throw fail(404, 'No private RPC is set up for that network.');
    const key = 'rpc:' + ip, now = Date.now(), recent = (hits.get(key) || []).filter((t) => now - t < 3600000);
    if (recent.length >= 3000) throw fail(429, 'Too many requests. Try again later.');
    recent.push(now); hits.set(key, recent);
    if (!body || Array.isArray(body) || !RPC_METHODS.has(body.method)) throw fail(400, 'That call is not allowed.');
    const r = await fetch(rpc, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ jsonrpc: '2.0', id: body.id == null ? 1 : body.id, method: body.method, params: Array.isArray(body.params) ? body.params : [] })
    }).catch(() => { throw fail(502, 'The RPC did not answer.'); });
    return { status: r.status === 429 ? 429 : 200, text: await r.text() };
  }

  // A logo the site owner uploads for a coin that was not launched here.
  function saveImage(dataUrl) {
    const png = readImage(dataUrl), id = crypto.randomBytes(8).toString('hex');
    fs.mkdirSync(imageDir, { recursive: true });
    fs.writeFileSync(path.join(imageDir, id + '.png'), png);
    return `/images/${id}.png`;
  }

  // Removes a coin's hosted details and image (for abusive uploads).
  function erase(id) {
    if (!/^[a-f0-9]{16}$/.test(String(id))) return;
    for (const f of [path.join(metaDir, id + '.json'), path.join(imageDir, id + '.png')]) fs.rmSync(f, { force: true });
  }

  // What the admin page needs to create a platform account, or claim from the one that is set.
  const platforms = () => Object.fromEntries(['mainnet', 'devnet'].map((c) => [c, {
    program: PROGRAMS[c],
    platformId: String((c === 'mainnet' ? env.PLATFORM_ID : env.DEVNET_PLATFORM_ID) || '').trim(),
    rpc: !!String((c === 'mainnet' ? env.RPC_URL : env.DEVNET_RPC_URL) || '').trim()
  }]));

  return { platforms, info, challenge, session, metadata, launched, proxy, erase, saveImage, metaDir, imageDir };
}

module.exports = { createLaunchpad, poolFor, curveFor, PUMP, b58decode, signedBy, PROGRAMS };
