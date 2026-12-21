// Team buys: up to three wallets made in the admin's browser, funded from the admin's wallet, that each buy the coin once
// right after it launches. Their addresses are registered with the site first and shown publicly as team wallets.
// Adapted from sshrader/solbund. Private keys never leave the browser.
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, createCloseAccountInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync, getMint, NATIVE_MINT } from '@solana/spl-token';
import { TxVersion, getPdaLaunchpadPoolId } from '@raydium-io/raydium-sdk-v2';
import BN from 'bn.js';
import { open, signAndSend, sendAndPoll, wait, message } from './common.js';
import { checkBuyTx } from './guard.js';
import { vaultPair, withUpgradedVaults } from './vaults.js';
import { loadRaydium } from './launch.js';

export const TEAM_LIMITS = {
  wallets: 3,
  buyEach: 0.5,       // SOL per wallet, one buy per coin
  buyTotal: 1.5,
  firstBuy: 2,        // the creator's own first buy on a team launch
  supplyPct: 12,      // no team buy once the creator and team hold this much of the supply
  spare: 0.015        // SOL per wallet on top of its buy, for the token account and fees
};
export const newWallet = () => Keypair.generate();
export const walletFrom = (secretKey) => Keypair.fromSecretKey(Uint8Array.from(secretKey));
const lamports = (sol) => Math.round(sol * LAMPORTS_PER_SOL);

export function checkTeamAmounts(count, buyEach) {
  if (!(count >= 1 && count <= TEAM_LIMITS.wallets)) throw new Error(`Use 1 to ${TEAM_LIMITS.wallets} wallets.`);
  if (!(buyEach >= 0.01 && buyEach <= TEAM_LIMITS.buyEach)) throw new Error(`Each wallet buys 0.01 to ${TEAM_LIMITS.buyEach} SOL.`);
  if (count * buyEach > TEAM_LIMITS.buyTotal + 1e-9) throw new Error(`Team buys are capped at ${TEAM_LIMITS.buyTotal} SOL in total.`);
}

// What each wallet holds: SOL, and the coin when one is named.
export async function teamBalances({ cluster, kps, mint }) {
  const { conn } = await open(cluster);
  return Promise.all(kps.map(async (kp) => {
    const sol = (await conn.getBalance(kp.publicKey)) / LAMPORTS_PER_SOL;
    let tokens = 0n;
    if (mint) {
      const account = getAssociatedTokenAddressSync(new PublicKey(mint), kp.publicKey);
      if (await conn.getAccountInfo(account)) tokens = BigInt((await conn.getTokenAccountBalance(account)).value.amount);
    }
    return { address: kp.publicKey.toBase58(), sol, tokens };
  }));
}

// One approval tops every wallet up to its buy plus the spare. A wallet that already has enough gets nothing more.
export async function fundTeam({ cluster, wallet, user, kps, buyEach }, step) {
  checkTeamAmounts(kps.length, buyEach);
  const { cfg, conn } = await open(cluster);
  const userKey = new PublicKey(user), target = lamports(buyEach + TEAM_LIMITS.spare), tx = new Transaction();
  for (const kp of kps) {
    const need = target - (await conn.getBalance(kp.publicKey));
    if (need > 0) tx.add(SystemProgram.transfer({ fromPubkey: userKey, toPubkey: kp.publicKey, lamports: need }));
  }
  if (!tx.instructions.length) return step('Funding')('ok', 'The wallets already have enough');
  await signAndSend(step, conn, cfg, wallet, userKey, tx, 'team funding');
}

// The share of supply, in percent, held by these wallets.
async function heldPct(conn, mint, owners) {
  const supply = Number((await getMint(conn, mint)).supply);
  let held = 0;
  for (const owner of owners) {
    const account = getAssociatedTokenAddressSync(mint, owner);
    if (await conn.getAccountInfo(account)) held += Number((await conn.getTokenAccountBalance(account)).value.amount);
  }
  return supply ? (held / supply) * 100 : 0;
}

// Sends what the SDK built for one team wallet, after a dry run. Newer program versions want other fee vault addresses.
async function sendBuilt(conn, out, kp, { program, platform, creator, check }) {
  let tx = out.transaction || (out.transactions && out.transactions[0]);
  if (!tx) throw new Error('Raydium did not return a transaction.');
  const simulate = (t) => conn.simulateTransaction(t, { sigVerify: false, replaceRecentBlockhash: true });
  let sim = await simulate(tx);
  if (sim.value.err && /"Custom":6002/.test(JSON.stringify(sim.value.err))) {
    tx = await withUpgradedVaults(conn, tx, program, [vaultPair.platform(program, platform, NATIVE_MINT), vaultPair.creator(program, creator, NATIVE_MINT)]);
    sim = await simulate(tx);
  }
  if (sim.value.err) throw new Error('The network rejected it: ' + JSON.stringify(sim.value.err) + ' ' + (sim.value.logs || []).slice(-3).join(' | '));
  if (check) await check(tx);
  const latest = await conn.getLatestBlockhash('confirmed');
  tx.message.recentBlockhash = latest.blockhash;
  tx.sign([kp, ...(out.signers || [])]);
  return sendAndPoll(conn, tx.serialize(), latest.lastValidBlockHeight);
}

// Every team wallet buys once, side by side. A wallet that already holds the coin is skipped. Just after a launch the
// network can lag behind or turn requests away, so a buy that certainly did not happen is tried again by itself.
const TRIES = 4;
async function again(work, done) {
  for (let n = 1; ; n++) {
    try { return await work(); }
    catch (e) {
      // Sent but not yet confirmed: it may still land, so buying again could buy twice.
      if (n >= TRIES || (e.signature && !e.failed)) throw e;
      done('run', `try ${n} did not work (${message(e).slice(0, 120)}), trying again`);
      await wait(2500 * n);
    }
  }
}

export async function teamBuy({ cluster, programId, platformId, mint, creator, kps, buyEach }, step) {
  checkTeamAmounts(kps.length, buyEach);
  const program = new PublicKey(programId), platform = new PublicKey(platformId), mintKey = new PublicKey(mint), creatorKey = new PublicKey(creator);
  const pool = getPdaLaunchpadPoolId(program, mintKey, NATIVE_MINT).publicKey;
  const ready = step('Waiting for the new coin');
  let cfg, conn;
  try {
    await again(async () => {
      ({ cfg, conn } = await open(cluster));
      for (let i = 0; !(await conn.getAccountInfo(pool)); i++) {
        if (i >= 20) throw new Error('The new coin is not visible on the network yet.');
        await wait(1000);
      }
      const pct = await heldPct(conn, mintKey, [creatorKey, ...kps.map((k) => k.publicKey)]);
      if (pct >= TEAM_LIMITS.supplyPct) throw new Error(`The creator and team already hold ${pct.toFixed(2)}% of the supply (limit ${TEAM_LIMITS.supplyPct}%).`);
    }, ready);
    ready('ok', 'Found it');
  } catch (e) { ready('err', message(e)); throw e; }
  const amount = lamports(buyEach);
  await Promise.all(kps.map(async (kp, i) => {
    const done = step(`Team wallet ${i + 1} buys`);
    try {
      await again(async () => {
        const [balance] = await teamBalances({ cluster, kps: [kp], mint });   // read each time, so it never buys twice
        if (balance.tokens > 0n) return done('ok', 'Holds the coin');
        const raydium = await loadRaydium(cfg, conn, kp.publicKey);
        const out = await raydium.launchpad.buyToken({ programId: program, mintA: mintKey, buyAmount: new BN(amount), slippage: new BN(1000), txVersion: TxVersion.V0 });
        await sendBuilt(conn, out, kp, { program, platform, creator: creatorKey, check: (tx) => checkBuyTx(conn, tx, { wallet: kp.publicKey, mint: mintKey, program, platform, lamports: amount }) });
        done('ok', `Bought with ${buyEach} SOL`);
      }, done);
    } catch (e) { done('err', message(e)); }
  }));
}

// Sells a wallet's coins back to the curve, or moves them to the admin's wallet, then returns its SOL.
export async function teamReturn({ cluster, programId, platformId, mint, creator, kps, user, sell }, step) {
  const { cfg, conn } = await open(cluster);
  const home = new PublicKey(user);
  const send = async (tx, kp) => {
    const latest = await conn.getLatestBlockhash('confirmed');
    tx.feePayer = kp.publicKey; tx.recentBlockhash = latest.blockhash; tx.sign(kp);
    return sendAndPoll(conn, tx.serialize(), latest.lastValidBlockHeight);
  };
  for (const [i, kp] of kps.entries()) {
    const done = step(`Team wallet ${i + 1}`);
    try {
      if (mint) {
        const mintKey = new PublicKey(mint), from = getAssociatedTokenAddressSync(mintKey, kp.publicKey);
        if (await conn.getAccountInfo(from)) {
          const amount = BigInt((await conn.getTokenAccountBalance(from)).value.amount);
          if (amount > 0n && sell) {
            const program = new PublicKey(programId);
            const raydium = await loadRaydium(cfg, conn, kp.publicKey);
            const out = await raydium.launchpad.sellToken({ programId: program, mintA: mintKey, sellAmount: new BN(amount.toString()), slippage: new BN(1500), txVersion: TxVersion.V0 });
            await sendBuilt(conn, out, kp, { program, platform: new PublicKey(platformId), creator: new PublicKey(creator) });
          } else if (amount > 0n) {
            const to = getAssociatedTokenAddressSync(mintKey, home), { decimals } = await getMint(conn, mintKey);
            await send(new Transaction().add(createAssociatedTokenAccountIdempotentInstruction(kp.publicKey, to, home, mintKey),
              createTransferCheckedInstruction(from, mintKey, to, kp.publicKey, amount, decimals)), kp);
          }
          await send(new Transaction().add(createCloseAccountInstruction(from, home, kp.publicKey)), kp);   // returns its rent
        }
      }
      const left = (await conn.getBalance(kp.publicKey)) - 5000;
      if (left > 0) await send(new Transaction().add(SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: home, lamports: left })), kp);
      done('ok', sell ? 'Sold and returned' : 'Returned');
    } catch (e) { done('err', message(e)); }
  }
}
