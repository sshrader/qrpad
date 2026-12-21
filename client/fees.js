// A coin creator's share of LaunchLab trade fees: what is waiting, and claiming it. One claim covers every coin the wallet
// created on LaunchLab. Taken from TechPad's src/launch.js.
import { ComputeBudgetProgram, PublicKey, Transaction } from '@solana/web3.js';
import { NATIVE_MINT, TOKEN_PROGRAM_ID, createCloseAccountInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { TxVersion } from '@raydium-io/raydium-sdk-v2';
import { vaultPair, swapKeys } from './vaults.js';
import { open, signAndSend } from './common.js';
import { loadRaydium } from './launch.js';

// ---------- creator fees ----------

const vaultBalance = async (conn, vault) => {
  const info = await conn.getAccountInfo(vault);
  return info ? Number((await conn.getTokenAccountBalance(vault)).value.uiAmountString) : 0;
};

// A fee vault can live at either of two addresses (the SDK's, or the one newer program versions use), and both can exist.
// Read both and report each one that holds money, so a fee is never missed because the other address was checked first.
async function heldIn(conn, pair) {
  const out = [];
  // A vault that does not exist holds nothing. A read that fails is an error, never shown as zero.
  for (const [key, upgraded] of [[pair.sdk, false], [pair.upgraded, true]]) out.push({ key, upgraded, sol: await vaultBalance(conn, key) });
  return out;
}
const total = (held) => held.reduce((a, v) => a + v.sol, 0);

export async function creatorFees(cluster, programId, address) {
  const { conn } = await open(cluster);
  return total(await heldIn(conn, vaultPair.creator(new PublicKey(programId), new PublicKey(address), NATIVE_MINT)));
}
// A claim states its own compute limit and priority fee, so the wallet has less to work out before it shows the fee.
function setBudget(tx, cfg) {
  if (tx.instructions.some((i) => i.programId.equals(ComputeBudgetProgram.programId))) return;
  tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitLimit({ units: 200000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: cfg.priority || 10000 }));
}

// Fees arrive as wrapped SOL. Closing that account in the same transaction turns it back into ordinary SOL.
const unwrap = (userKey) => createCloseAccountInstruction(getAssociatedTokenAddressSync(NATIVE_MINT, userKey, false, TOKEN_PROGRAM_ID), userKey, userKey);

// Builds one claim per vault that holds money (pointing the SDK's claim at the newer address when that is where the money is), in one transaction.
async function claimFrom(conn, program, pair, build) {
  const tx = new Transaction();
  for (const held of await heldIn(conn, pair)) {
    if (held.sol <= 0) continue;
    const { transaction } = await build();
    if (held.upgraded) swapKeys(transaction.instructions, program, [pair]);
    tx.add(...transaction.instructions.filter((ix) => !ix.programId.equals(ComputeBudgetProgram.programId)));
  }
  if (!tx.instructions.length) throw new Error('There is nothing to claim yet.');
  return tx;
}

export async function claimCreatorFees({ cluster, programId, wallet, user }, step) {
  const { cfg, conn } = await open(cluster);
  const userKey = new PublicKey(user);
  const raydium = await loadRaydium(cfg, conn, userKey);
  const program = new PublicKey(programId), pair = vaultPair.creator(program, userKey, NATIVE_MINT);
  const tx = await claimFrom(conn, program, pair, () => raydium.launchpad.claimCreatorFee({ programId: program, mintB: NATIVE_MINT, txVersion: TxVersion.LEGACY }));
  tx.add(unwrap(userKey));
  setBudget(tx, cfg);
  return signAndSend(step, conn, cfg, wallet, userKey, tx, 'claim');
}

