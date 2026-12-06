// Platform and merchant operations: deposit (mint), withdrawal (burn), merchant refund and freeze.
// Shared by the scripts (06, 07, 14) and the web server. Each one writes an event to the audit topic.
import {
  TokenMintTransaction,
  TokenBurnTransaction,
  TransferTransaction,
  TokenFreezeTransaction,
  TokenUnfreezeTransaction,
} from "@hiero-ledger/sdk";
import { operatorKey, loadKey } from "../lib/client.js";
import { audit } from "../lib/audit.js";
import { toUnits } from "./mandate.js";

export const MERCHANT_ENV = Object.freeze({ paperline: "MERCHANT_PAPERLINE", stackhub: "MERCHANT_STACKHUB", voltix: "MERCHANT_VOLTIX" });

function positive(amount) {
  const n = Number(amount);
  if (!(n > 0) || toUnits(n) < 1) throw Object.assign(new Error("amount must be at least 0.01"), { httpStatus: 400 });
  return n;
}

function merchantEnv(merchant) {
  const env = MERCHANT_ENV[merchant];
  if (!env || !process.env[`${env}_ID`]) throw Object.assign(new Error(`unknown merchant "${merchant}"`), { httpStatus: 400 });
  return env;
}

async function done(client, resp) {
  await resp.getReceipt(client);
  return resp.transactionId.toString();
}

// The user sends dollars off-chain; the platform mints the same amount to the treasury (supply key)
// and transfers it to the user. The treasury is the fee collector, so this leg pays no fee.
export async function deposit(client, amount) {
  const n = positive(amount);
  const tokenId = process.env.TOKEN_ID;
  const units = toUnits(n);
  const mintTx = await new TokenMintTransaction().setTokenId(tokenId).setAmount(units).freezeWith(client).sign(operatorKey);
  const mint = await done(client, await mintTx.execute(client));
  const transfer = await done(
    client,
    await new TransferTransaction()
      .addTokenTransfer(tokenId, process.env.OPERATOR_ID, -units)
      .addTokenTransfer(tokenId, process.env.USER_ID, units)
      .execute(client),
  );
  await audit(client, { event: "deposit", user: process.env.USER_ID, amount: n, mint_tx: mint, transfer_tx: transfer });
  return { amount: n, mintTx: mint, transferTx: transfer };
}

// The user returns TUSD to the treasury (signed by the user) and the platform burns it,
// so the supply always matches what users hold.
export async function withdraw(client, amount) {
  const n = positive(amount);
  const tokenId = process.env.TOKEN_ID;
  const units = toUnits(n);
  const tx = await new TransferTransaction()
    .addTokenTransfer(tokenId, process.env.USER_ID, -units)
    .addTokenTransfer(tokenId, process.env.OPERATOR_ID, units)
    .freezeWith(client)
    .sign(loadKey("USER_KEY"));
  const transfer = await done(client, await tx.execute(client));
  const burnTx = await new TokenBurnTransaction().setTokenId(tokenId).setAmount(units).freezeWith(client).sign(operatorKey);
  const burn = await done(client, await burnTx.execute(client));
  await audit(client, { event: "withdrawal", user: process.env.USER_ID, amount: n, transfer_tx: transfer, burn_tx: burn });
  return { amount: n, transferTx: transfer, burnTx: burn };
}

// Merchant → user, signed by the merchant. The 1% network fee applies, as on any transfer between two holders.
export async function refund(client, { merchant, amount, reason = null }) {
  const env = merchantEnv(merchant);
  const n = positive(amount);
  const tokenId = process.env.TOKEN_ID;
  const tx = await new TransferTransaction()
    .addTokenTransfer(tokenId, process.env[`${env}_ID`], -toUnits(n))
    .addTokenTransfer(tokenId, process.env.USER_ID, toUnits(n))
    .freezeWith(client)
    .sign(loadKey(`${env}_KEY`));
  const transfer = await done(client, await tx.execute(client));
  await audit(client, { event: "refund", merchant, user: process.env.USER_ID, amount: n, reason, transfer_tx: transfer });
  return { merchant, amount: n, transferTx: transfer };
}

// Signed by the freeze key (the platform). A frozen account can neither send nor receive TUSD,
// so the agent's payments to it fail on the network even inside the mandate.
export async function setMerchantFrozen(client, { merchant, frozen }) {
  const env = merchantEnv(merchant);
  const account = process.env[`${env}_ID`];
  const T = frozen ? TokenFreezeTransaction : TokenUnfreezeTransaction;
  const tx = await new T().setAccountId(account).setTokenId(process.env.TOKEN_ID).freezeWith(client).sign(operatorKey);
  const txId = await done(client, await tx.execute(client));
  await audit(client, { event: frozen ? "merchant_frozen" : "merchant_unfrozen", merchant, account, tx_id: txId });
  return { merchant, frozen, txId };
}
