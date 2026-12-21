// The site owner's LaunchLab platform account: create it once, then collect its share of trade fees.
// Taken from TechPad's src/launch.js. Exported through window.LaunchKit and used by the admin page.
import { PublicKey, Transaction, ComputeBudgetProgram } from '@solana/web3.js';
import { NATIVE_MINT, TOKEN_PROGRAM_ID, createCloseAccountInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { TxVersion, PlatformConfig, getPdaPlatformId } from '@raydium-io/raydium-sdk-v2';
import BN from 'bn.js';
import { open, signAndSend } from './common.js';
import { vaultPair, swapKeys } from './vaults.js';
import { loadRaydium } from './launch.js';

// Creates the platform owned by the signing wallet and returns its address. A wallet can own only one on each network,
// so one that already has a platform (for another site, say) gets that one's name back and nothing is sent.
export async function createPlatform({ cluster, programId, wallet, user, name, web, img, feeBps, creatorFeeBps }, step) {
  const { cfg, conn } = await open(cluster);
  const userKey = new PublicKey(user), program = new PublicKey(programId);
  const platformId = getPdaPlatformId(program, userKey).publicKey;
  const found = await conn.getAccountInfo(platformId);
  if (found) {
    const owner = new TextDecoder().decode(Uint8Array.from(PlatformConfig.decode(found.data).name)).replace(/\0+$/, '');
    return { id: platformId.toBase58(), existing: owner || 'unnamed' };
  }
  if (!(feeBps >= 0 && feeBps <= 200)) throw new Error('The platform fee must be 0 to 2%.');
  if (!(creatorFeeBps >= 0 && creatorFeeBps <= 50)) throw new Error('The creator fee must be 0 to 0.5%.');
  const raydium = await loadRaydium(cfg, conn, userKey);
  const cpmm = await raydium.api.getCpmmConfigs();
  const first = cpmm.find((c) => c.index === 0) || cpmm[0];
  if (!first) throw new Error('Could not read the CPMM pool settings from Raydium.');
  const { transaction } = await raydium.launchpad.createPlatformConfig({
    programId: program, platformAdmin: userKey, platformClaimFeeWallet: userKey, platformLockNftWallet: userKey, platformVestingWallet: userKey,
    cpConfigId: new PublicKey(first.id), transferFeeExtensionAuth: userKey,
    // At graduation 90% of the pool's liquidity is burned and 10% is locked for the platform.
    migrateCpLockNftScale: { platformScale: new BN(100000), creatorScale: new BN(0), burnScale: new BN(900000) },
    feeRate: new BN(Math.round(feeBps * 100)), creatorFeeRate: new BN(Math.round(creatorFeeBps * 100)),
    name, web, img, txVersion: TxVersion.LEGACY
  });
  await signAndSend(step, conn, cfg, wallet, userKey, transaction, 'platform setup');
  return { id: platformId.toBase58(), existing: '' };
}

// A fee vault can live at either of two addresses (the SDK's, or the one newer program versions use). Read both.
async function heldIn(conn, pair) {
  const out = [];
  for (const [key, upgraded] of [[pair.sdk, false], [pair.upgraded, true]]) {
    const sol = await conn.getTokenAccountBalance(key).then((r) => Number(r.value.uiAmount) || 0).catch(() => 0);
    out.push({ upgraded, sol });
  }
  return out;
}

// Sends the platform's waiting fees to its wallet. Returns the SOL claimed, 0 if there was nothing.
export async function claimPlatformFees({ cluster, programId, platformId, wallet, user }, step) {
  const { cfg, conn } = await open(cluster);
  const userKey = new PublicKey(user), program = new PublicKey(programId), platformKey = new PublicKey(platformId);
  const pair = vaultPair.platform(program, platformKey, NATIVE_MINT);
  const held = (await heldIn(conn, pair)).filter((v) => v.sol > 0);
  if (!held.length) return 0;
  const raydium = await loadRaydium(cfg, conn, userKey), tx = new Transaction();
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 200000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: cfg.priority || 10000 }));
  for (const vault of held) {
    const { transaction } = await raydium.launchpad.claimVaultPlatformFee({ programId: program, platformId: platformKey, mintB: NATIVE_MINT, txVersion: TxVersion.LEGACY });
    if (vault.upgraded) swapKeys(transaction.instructions, program, [pair]);
    tx.add(...transaction.instructions.filter((ix) => !ix.programId.equals(ComputeBudgetProgram.programId)));
  }
  // Fees arrive as wrapped SOL. Closing that account in the same transaction turns it back into ordinary SOL.
  tx.add(createCloseAccountInstruction(getAssociatedTokenAddressSync(NATIVE_MINT, userKey, false, TOKEN_PROGRAM_ID), userKey, userKey));
  await signAndSend(step, conn, cfg, wallet, userKey, tx, 'platform fee claim');
  return held.reduce((sum, v) => sum + v.sol, 0);
}
