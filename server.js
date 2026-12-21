'use strict';
// QRPad: serves the pages, reads each coin's holders and launches nothing itself. The launcher's own wallet does that.
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { createCoin } = require('./world/coin');
const { createStore } = require('./world/store');
const { demoHolders } = require('./world/holders');
const { chainHolders, defaultCluster, readMint, readName, rpcFor, toUnits } = require('./world/chain-holders');
const { createLaunchpad } = require('./world/launchpad');
const { createMarket } = require('./world/market');
const { cleanLink } = require('./world/link');
const { createTicker } = require('./world/ticker');

const env = process.env;
const num = (v, def, lo, hi) => (v === undefined || v === '' || !Number.isFinite(Number(v)) ? def : Math.max(lo, Math.min(hi, Number(v))));
const PORT = Number(env.PORT) || 3000;
const HOST = env.HOST || '0.0.0.0';
const DATA_DIR = env.DATA_DIR || env.RAILWAY_VOLUME_MOUNT_PATH || (fs.existsSync('/data') ? '/data' : path.join(__dirname, 'data'));
const TEMPORARY = !!env.RAILWAY_ENVIRONMENT && !env.RAILWAY_VOLUME_MOUNT_PATH;   // Railway with no volume: saves are lost on redeploy
const ADMIN_TOKEN = String(env.ADMIN_TOKEN || '').trim();
const TEAM_BUY = env.TEAM_BUY === 'on';   // lets the admin page fund team wallets and buy with them at launch
const MAX_COINS = num(env.MAX_COINS, 100, 1, 500);
const MAX_SHOWN = num(env.MAX_HOLDERS, 2000, 1, 5000);
const HOLDER_POLL_SECONDS = num(env.HOLDER_POLL_SECONDS, 30, 10, 3600);
const EXCLUDE_WALLETS = new Set(String(env.EXCLUDE_WALLETS || '').split(',').map((w) => w.trim()).filter(Boolean));
const SITE_NAME = String(env.SITE_NAME || 'QRPad').slice(0, 40);
const CA_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const ID_RE = '[A-Za-z0-9]{4,44}';

/* ---------- coins ---------- */
const store = createStore(DATA_DIR);
const saved = store.load();
const coins = new Map();   // ca (or 'demo') -> running coin
// Wallets the team has bought with. Shown publicly as such on every coin, and never removed.
const team = new Set(saved.team);

const clean = (v, max) => String(v || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
const recordsFrom = (rows) => new Map(Object.entries(rows || {}).map(([w, [since, gone]]) => [w, { since, gone }]));
const shortName = (ca) => ca.slice(0, 4) + '...' + ca.slice(-4);
// A coin added without a name or ticker gets the ones stored on the chain.
async function fillName(coin, url, cluster) {
  const config = coin.config;
  if (config.name !== shortName(config.ca) && config.symbol !== 'COIN') return;
  const found = await readName(url, config.ca, cluster);
  if (!found || coins.get(config.ca) !== coin) return;
  if (coin.config.name === shortName(config.ca) && clean(found.name, 40)) coin.config.name = clean(found.name, 40);
  if (coin.config.symbol === 'COIN' && clean(found.symbol, 12)) coin.config.symbol = clean(found.symbol, 12);
}

function start(config) {
  const demo = config.ca === 'demo';
  const old = coins.get(config.ca);
  if (old) old.stop();
  const coin = old || createCoin(recordsFrom(saved.records[config.ca]));
  coin.config = config;
  coin.status = { holders: null, error: null };
  coin.stop = () => {};
  coins.set(config.ca, coin);
  if (demo) {
    demoHolders(60, (list, mint) => { coin.update(list, mint); coin.status = { holders: list.length, error: null }; });
    return coin;
  }
  let url, cluster;
  try { ({ url, cluster } = rpcFor(env, config.cluster)); } catch (e) { coin.status.error = e.message; return coin; }
  coin.stop = chainHolders({ url, cluster, mint: config.ca, minHold: config.minHold, exclude: EXCLUDE_WALLETS,
    // coins nobody has looked at for a while are read less often
    everyMs: () => HOLDER_POLL_SECONDS * (Date.now() - (coin.seen || 0) < 120000 ? 1000 : 4000) },
    (list, mint) => coin.update(list, mint),
    (status) => {
      if (status.error && status.error !== coin.status.error) console.error(`${config.symbol}: holder read failed: ${status.error}`);
      coin.status = Object.assign({}, coin.status, status);
    });
  fillName(coin, url, cluster);
  return coin;
}

function drop(ca) {
  const coin = coins.get(ca);
  if (!coin) return;
  coin.stop();
  coins.delete(ca);
}

// A made-up demo coin is shown only while there are no real ones.
function demoIfEmpty() {
  const real = Array.from(coins.keys()).some((k) => k !== 'demo');
  if (real) drop('demo');
  else if (!coins.has('demo')) start({ ca: 'demo', name: 'Demo coin', symbol: 'DEMO', minHold: '0' });
}

// Coins saved earlier, plus TOKEN_CA from the settings.
const envCa = String(env.TOKEN_CA || '').trim();
if (envCa && !CA_RE.test(envCa)) throw new Error('TOKEN_CA is not a Solana address');
toUnits(env.MIN_HOLD || '0', 0);
if (envCa && !saved.coins.some((c) => c.ca === envCa)) saved.coins.push({ ca: envCa, name: clean(env.TOKEN_NAME, 40) || envCa.slice(0, 4) + '...' + envCa.slice(-4), symbol: clean(env.TOKEN_SYMBOL, 12) || 'COIN', minHold: env.MIN_HOLD || '0', addedAt: Date.now() });
// Coins saved before each had its own network were all read from CLUSTER, so they keep it.
for (const c of saved.coins) start(Object.assign(c, { cluster: c.cluster || defaultCluster(env) }));
demoIfEmpty();

function save() {
  const list = [], records = {};
  for (const [ca, coin] of coins) {
    if (ca === 'demo') continue;
    list.push(coin.config);
    records[ca] = Object.fromEntries(Array.from(coin.records, ([w, r]) => [w, [r.since, r.gone]]));
  }
  try { store.save({ coins: list, records, team: Array.from(team) }); return true; } catch (e) { console.error('Could not save: ' + e.message); return false; }
}
setInterval(save, 30000);
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { save(); process.exit(0); });

/* ---------- web server ---------- */
const PUBLIC = path.join(__dirname, 'public');
const FONT = require.resolve('@fontsource/cinzel/files/cinzel-latin-700-normal.woff2');
const html = (f) => [path.join(PUBLIC, f), 'text/html'];
const js = (f) => [path.join(PUBLIC, f), 'text/javascript'];
const FILES = {
  '/': html('home.html'), '/admin': html('admin.html'), '/coin': html('coin.html'),
  '/style.css': [path.join(PUBLIC, 'style.css'), 'text/css'],
  '/icon.png': [path.join(PUBLIC, 'icon.png'), 'image/png'],
  '/logo.svg': [path.join(PUBLIC, 'logo.svg'), 'image/svg+xml'],
  '/sol.png': [path.join(PUBLIC, 'sol.png'), 'image/png'],
  '/font.woff2': [FONT, 'font/woff2'],
  '/launch-kit.js': [path.join(__dirname, 'dist', 'launch.js'), 'text/javascript'],
  '/art.js': [path.join(__dirname, 'dist', 'art.mjs'), 'text/javascript']
};
for (const f of ['team', 'ui', 'nav', 'bg', 'ticker', 'home', 'coin', 'account', 'launcher', 'fees', 'money', 'square', 'wallet', 'admin', 'platform-admin']) FILES[`/${f}.js`] = js(`${f}.js`);
let tick = null;
const cache = new Map();
function load(route) {
  let f = cache.get(route);
  if (!f) {
    const [file, type] = FILES[route], body = fs.readFileSync(file);
    f = { type: type.startsWith('text/') ? type + '; charset=utf-8' : type, body, gz: zlib.gzipSync(body) };
    cache.set(route, f);
  }
  return f;
}

function reply(req, res, status, type, body, gz) {
  const zip = gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  res.writeHead(status, Object.assign({ 'Content-Type': type, 'Cache-Control': 'no-cache' }, zip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}));
  res.end(req.method === 'HEAD' ? undefined : zip ? gz : body);
}
function json(req, res, status, data) {
  const body = JSON.stringify(data);
  reply(req, res, status, 'application/json; charset=utf-8', body, body.length > 1400 ? zlib.gzipSync(body) : null);
}

const coinSummary = ([ca, c]) => ({ ca, name: c.config.name, symbol: c.config.symbol, demo: ca === 'demo', founder: !!c.config.founder, pinned: ca === envCa,
  cluster: c.config.cluster || null, venue: c.config.venue || null, split: !!c.config.split, logo: !!c.config.logo, anim: c.config.anim || null, target: c.config.target || 'page', targetUrl: c.config.target === 'custom' ? c.config.url || null : null, scans: c.config.scans || 0, creator: c.config.creator || null, image: c.config.image || null, launched: !!c.config.meta,
  description: c.config.description || '', addedAt: c.config.addedAt || 0, market: market.get(ca), // team wallets are not counted as holders
  holders: c.status.holders === null ? null : c.status.holders - c.holders().filter((h) => team.has(h.w)).length, error: c.status.error });
// The biggest holders, shown on the coin's page as their QR coins.
const top = (c) => c.holders().slice(0, 5).map((h) => h.w);
function coinPage(ca, coin) {
  coin.seen = Date.now();
  const creator = coin.config.creator || null;
  const all = coin.holders(), own = all.filter((h) => h.w === creator || team.has(h.w));
  return Object.assign(coinSummary([ca, coin]), { site: SITE_NAME, creatorHolds: creator ? coin.find(creator) : null,
    teamWallets: all.filter((h) => team.has(h.w)).length, teamPct: +own.reduce((sum, h) => sum + h.pct, 0).toFixed(2),
    list: all.slice(0, MAX_SHOWN).map((h) => (team.has(h.w) ? Object.assign({ team: true }, h) : h)) });
}

/* ---------- admin ---------- */
let failures = 0;
setInterval(() => { failures = 0; }, 60000);
function isAdmin(req) {
  const got = crypto.createHash('sha256').update(String(req.headers['x-admin-token'] || '')).digest();
  return crypto.timingSafeEqual(got, crypto.createHash('sha256').update(ADMIN_TOKEN).digest());
}
function readBody(req, max = 4096) {
  return new Promise((resolve, reject) => {
    let text = '';
    req.on('data', (d) => { text += d; if (text.length > max) { reject(new Error('Too much data')); req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(text)); } catch (e) { reject(new Error('Not valid JSON')); } });
    req.on('error', reject);
  });
}
async function addCoin(body) {
  const ca = clean(body.ca, 60);
  if (!CA_RE.test(ca)) throw new Error('That is not a Solana contract address.');
  const known = coins.get(ca);
  const chosen = body.cluster || (known && known.config.cluster) || defaultCluster(env);
  if (chosen !== 'mainnet' && chosen !== 'devnet') throw new Error('The network must be mainnet or devnet.');
  const config = Object.assign({}, known && known.config, {
    ca, cluster: chosen,
    name: clean(body.name, 40) || (known && known.config.name) || shortName(ca),
    symbol: clean(body.symbol, 12) || (known && known.config.symbol) || 'COIN',
    minHold: clean(body.minHold, 30) || (known && known.config.minHold) || '0',
    addedAt: (known && known.config.addedAt) || Date.now()
  });
  const creator = clean(body.creator, 60);
  if (creator && !CA_RE.test(creator)) throw new Error('The creator wallet is not a Solana address.');
  if (creator) config.creator = creator;
  toUnits(config.minHold, 0);
  const logo = body.image ? String(body.image) : '';
  const { url, cluster } = rpcFor(env, chosen);
  await readMint(url, ca, cluster);   // refuse anything that is not a coin on this network
  if (!coins.has(ca) && Array.from(coins.keys()).filter((k) => k !== 'demo').length >= MAX_COINS) throw new Error(`The limit is ${MAX_COINS} coins.`);
  if (logo) config.image = launchpad.saveImage(logo);
  start(config);
  demoIfEmpty();
  market.soon();
}

/* ---------- launcher ---------- */
const realCoins = () => Array.from(coins.keys()).filter((k) => k !== 'demo').length;
const launchpad = createLaunchpad({
  env, dataDir: DATA_DIR, siteName: SITE_NAME,
  room: () => realCoins() < MAX_COINS,
  listed: (ca) => coins.has(ca),
  onListed: (coin) => { start(Object.assign({ minHold: '0', addedAt: Date.now() }, coin, { scans: 0 })); demoIfEmpty(); save(); market.soon(); }
});
const market = createMarket({ env, list: () => Array.from(coins, ([ca, c]) => ({ ca, cluster: c.config.cluster, venue: c.config.venue })).filter((c) => c.ca !== 'demo') });
// The site's own address, written into each new coin's metadata. Set PUBLIC_URL to fix it.
function baseUrl(req) {
  if (env.PUBLIC_URL) return env.PUBLIC_URL.replace(/\/+$/, '');
  if (env.RAILWAY_PUBLIC_DOMAIN) return 'https://' + env.RAILWAY_PUBLIC_DOMAIN;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? 'https' : 'http';
  return proto + '://' + req.headers.host;
}
// Railway puts the real client last in X-Forwarded-For; earlier entries can be forged.
const clientIp = (req) => String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress || 'unknown';

async function launchApi(req, res, route) {
  try {
    // JSON only: other sites cannot send that from a visitor's browser without permission.
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return json(req, res, 415, { error: 'Send JSON.' });
    const rpc = route.match(/^\/api\/rpc\/(mainnet|devnet)$/);
    const body = await readBody(req, rpc ? 200 * 1024 : route === '/api/launch/metadata' ? 1024 * 1024 : 4096);
    if (!body || typeof body !== 'object') return json(req, res, 400, { error: 'Send a JSON object.' });
    const ip = clientIp(req), token = String(req.headers.authorization || '').replace(/^Bearer /, '');
    if (rpc) { const out = await launchpad.proxy(rpc[1], body, ip, !!ADMIN_TOKEN && !!req.headers['x-admin-token'] && failures < 20 && isAdmin(req)); return reply(req, res, out.status, 'application/json; charset=utf-8', out.text); }
    if (route === '/api/launch/challenge') return json(req, res, 200, launchpad.challenge(body, ip));
    if (route === '/api/launch/session') return json(req, res, 200, launchpad.session(body));
    if (route === '/api/launch/metadata') return json(req, res, 200, launchpad.metadata(body, token, ip, baseUrl(req)));
    if (route === '/api/launch/listed') return json(req, res, 200, await launchpad.launched(body, token, ip));
    return json(req, res, 404, { error: 'Not found' });
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent && !res.destroyed) json(req, res, e.status || 400, { error: e.status ? e.message : 'That request could not be handled.' });
  }
}

// Hosted coin details and images. Wallets and explorers read these from other sites.
function hosted(req, res, route) {
  const m = route.match(/^\/(metadata)\/([a-f0-9]{16})\.json$/) || route.match(/^\/(images)\/([a-f0-9]{16})\.(png|gif)$/);
  if (!m) return false;
  const meta = m[1] === 'metadata';
  fs.readFile(path.join(meta ? launchpad.metaDir : launchpad.imageDir, m[2] + (meta ? '.json' : '.' + m[3])), (err, body) => {
    if (err) return reply(req, res, 404, 'text/plain', 'Not found');
    res.setHeader('Access-Control-Allow-Origin', '*');
    reply(req, res, 200, meta ? 'application/json; charset=utf-8' : m[3] === 'gif' ? 'image/gif' : 'image/png', body);
  });
  return true;
}

async function admin(req, res, route) {
  if (!ADMIN_TOKEN) return json(req, res, 503, { error: 'Set ADMIN_TOKEN on the server to use the admin page.' });
  if (failures >= 20) return json(req, res, 429, { error: 'Too many wrong passwords. Wait a minute.' });
  if (!isAdmin(req)) { failures++; return json(req, res, 401, { error: 'Wrong admin password.' }); }
  try {
    if (route.startsWith('/api/admin/founder/') && (req.method === 'POST' || req.method === 'DELETE')) {
      // One coin at a time is featured, shown first on the front page.
      const ca = route.slice('/api/admin/founder/'.length);
      if (ca === 'demo' || !coins.has(ca)) return json(req, res, 404, { error: 'No such coin.' });
      for (const [other, coin] of coins) if (req.method === 'POST' || other === ca) delete coin.config.founder;
      if (req.method === 'POST') coins.get(ca).config.founder = true;
    } else if (route.startsWith('/api/admin/target/') && req.method === 'POST') {
      const ca = route.slice('/api/admin/target/'.length), coin = coins.get(ca);
      if (ca === 'demo' || !coin) return json(req, res, 404, { error: 'No such coin.' });
      const { target, url } = await readBody(req);
      if (target === 'custom') {
        const link = cleanLink(url);
        if (!link) throw new Error('Enter a full https:// address on a real website.');
        coin.config.target = 'custom'; coin.config.url = link;
        return json(req, res, 200, { ok: true });
      }
      if (!Object.hasOwn(TARGETS, target) || targetFor(coin, target) !== target) throw new Error('That coin cannot open there (outside sites list mainnet coins, pump.fun only pump.fun coins).');
      coin.config.target = target;
    } else if (route === '/api/admin/team' && req.method === 'GET') {
      return json(req, res, 200, { enabled: TEAM_BUY, wallets: Array.from(team) });
    } else if (route === '/api/admin/team' && req.method === 'POST') {
      // Registered before the page will fund them, so a team buy is never unlabelled.
      if (!TEAM_BUY) return json(req, res, 403, { error: 'Team buys are off. Set TEAM_BUY=on on the server.' });
      if (TEMPORARY && launchpad.info().cluster === 'mainnet') return json(req, res, 409, { error: 'Attach a Railway volume first, or the team labels would be lost on redeploy.' });
      const { wallets } = await readBody(req);
      if (!Array.isArray(wallets) || !wallets.length || wallets.length > 3 || !wallets.every((w) => typeof w === 'string' && CA_RE.test(w))) throw new Error('Send 1 to 3 wallet addresses.');
      wallets.forEach((w) => team.add(w));
      if (!save()) return json(req, res, 500, { error: 'Could not save the team wallets, so do not fund them.' });
      return json(req, res, 200, { wallets: Array.from(team) });
    } else if (route === '/api/admin/coins' && req.method === 'POST') await addCoin(await readBody(req, 600 * 1024));
    else if (route.startsWith('/api/admin/coins/') && req.method === 'DELETE') {
      const ca = route.slice('/api/admin/coins/'.length);
      if (ca === 'demo' || !coins.has(ca)) return json(req, res, 404, { error: 'No such coin.' });
      if (ca === envCa) return json(req, res, 409, { error: 'This coin comes from TOKEN_CA. Remove that variable on the server first.' });
      if (/[?&]erase=1\b/.test(req.url)) launchpad.erase(coins.get(ca).config.meta);
      drop(ca); delete saved.records[ca]; demoIfEmpty();
    } else if (route === '/api/admin/platform' && req.method === 'GET') return json(req, res, 200, { site: SITE_NAME, web: baseUrl(req), networks: launchpad.platforms() });
    else if (!(route === '/api/admin/coins' && req.method === 'GET')) return json(req, res, 404, { error: 'Not found' });
    const stored = req.method === 'GET' ? true : save();
    return json(req, res, 200, { coins: Array.from(coins, coinSummary), temporary: TEMPORARY, stored });
  } catch (e) { return json(req, res, 400, { error: e.message }); }
}

// A QR coin as a picture of its own, for links: /art/<coin>.svg is the coin's badge, /art/<coin>/<wallet>.svg a holder.
let artModule = null;   // loaded on first use, so the server still starts before the first build
const art = () => artModule || (artModule = import(pathToFileURL(path.join(__dirname, 'dist', 'art.mjs')).href));
async function picture(req, res, ca, wallet) {
  const coin = coins.get(ca);
  const opts = { base: baseUrl(req), crown: !!wallet && !!coin && coin.config.creator === wallet, frame: !!wallet };
  res.setHeader('Access-Control-Allow-Origin', '*');
  const mod = await art(), t = mod.traits(ca, wallet, opts);
  const look = (coin && coin.config) || {};
  const body = wallet ? mod.svg(ca, wallet, opts) : mod.coinSvg(t.url, { theme: Number.isInteger(look.theme) ? look.theme : t.theme, emblem: look.emblem || 'bolt' });
  reply(req, res, 200, 'image/svg+xml', body, zlib.gzipSync(body));
}

// Where a coin's QR code opens. The code holds this site's /q/<coin> address, so the destination can change after the coin is out.
const TARGETS = {
  page: (ca) => `/c/${ca}`, pump: (ca) => `https://pump.fun/coin/${ca}`, dex: (ca) => `https://dexscreener.com/solana/${ca}`,
  gmgn: (ca) => `https://gmgn.ai/sol/token/${ca}`, jup: (ca) => `https://jup.ag/swap/SOL-${ca}`
};
// Outside sites list mainnet coins only; pump.fun only a coin that was launched there.
const targetFor = (coin, target) => target === 'custom' ? (cleanLink(coin.config.url) ? 'custom' : 'page') : (Object.hasOwn(TARGETS, target) && (target === 'page' || (coin.config.cluster === 'mainnet' && (target !== 'pump' || coin.config.venue === 'pump'))) ? target : 'page');
function scanned(req, res, ca) {
  const coin = coins.get(ca);
  const kind = coin ? targetFor(coin, coin.config.target) : 'page';
  const to = kind === 'custom' ? cleanLink(coin.config.url) : TARGETS[kind](ca);
  if (coin && req.method === 'GET') coin.config.scans = (coin.config.scans || 0) + 1;   // saved with the coins every 30 seconds
  res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' });
  res.end();
}

const server = http.createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const route = req.url.split('?')[0];
  if (route.startsWith('/api/admin/')) return admin(req, res, route);
  if (req.method === 'POST' && /^\/api\/(launch|rpc)\//.test(route)) return launchApi(req, res, route);
  if (req.method !== 'GET' && req.method !== 'HEAD') return reply(req, res, 405, 'text/plain', 'Method not allowed');
  if (route === '/healthz') return json(req, res, 200, { ok: true, coins: coins.size });
  if (route === '/api/launch/info') return json(req, res, 200, Object.assign(launchpad.info(), { web: baseUrl(req) }));
  if (hosted(req, res, route)) return;
  if (route === '/api/ticker') {
    const cluster = env.LAUNCH_CLUSTER === 'mainnet' ? 'mainnet' : 'devnet', real = Array.from(coins).filter(([ca]) => ca !== 'demo').map(([, c]) => c);
    tick = tick || createTicker(env, () => rpcFor(env, cluster));
    return tick().then((values) => json(req, res, 200, Object.assign({ cluster, coins: real.length, scans: real.reduce((n, c) => n + (c.config.scans || 0), 0) }, values)));
  }
  if (route === '/api/coins') return json(req, res, 200, { site: SITE_NAME, coins: Array.from(coins, ([ca, c]) => Object.assign(coinSummary([ca, c]), { top: top(c) })) });

  const one = route.match(new RegExp(`^/api/coins/(${ID_RE})$`));
  if (one) {
    const coin = coins.get(one[1]);
    return coin ? json(req, res, 200, coinPage(one[1], coin)) : json(req, res, 404, { error: 'No such coin.' });
  }
  const wallet = route.match(/^\/api\/find\/([1-9A-HJ-NP-Za-km-z]{32,44})$/);
  if (wallet) return json(req, res, 200, { coins: Array.from(coins).flatMap(([ca, c]) => {
    const h = c.find(wallet[1]), creator = c.config.creator === wallet[1];
    return h || creator ? [{ ca, name: c.config.name, symbol: c.config.symbol, rank: h ? h.rank : 0, creator }] : [];
  }) });

  const pic = route.match(new RegExp(`^/art/(${ID_RE})(?:/(${ID_RE}))?\\.svg$`));
  if (pic) return picture(req, res, pic[1], pic[2] || '').catch((e) => { console.error(e); reply(req, res, 500, 'text/plain', 'Could not draw that'); });

  const scan = route.match(new RegExp(`^/q/(${ID_RE})$`));
  if (scan) return scanned(req, res, scan[1]);

  const file = new RegExp(`^/c/${ID_RE}$`).test(route) ? '/coin' : route;
  if (Object.hasOwn(FILES, file)) {
    let f;
    try { f = load(file); } catch (e) { return reply(req, res, 404, 'text/plain', 'Not built yet. Run npm run build.'); }
    return reply(req, res, 200, f.type, f.body, f.gz);
  }
  reply(req, res, 404, 'text/plain', 'Not found');
});
// After the saved coins are loaded.
market.start();
server.listen(PORT, HOST, () => console.log(`${SITE_NAME} on port ${PORT}: ${coins.has('demo') ? 'demo coin' : coins.size + ' coin(s)'}, data in ${DATA_DIR}${TEMPORARY ? ' (NO VOLUME: lost on redeploy)' : ''}`));
