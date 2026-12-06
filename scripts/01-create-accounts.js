// Creates the user and three merchants. The operator account is the platform: TUSD issuer,
// treasury, fee collector and the only account allowed to write to the audit topic.
import { PrivateKey, AccountCreateTransaction, Hbar } from "@hiero-ledger/sdk";
import { buildClient } from "../lib/client.js";
import { appendEnv } from "../lib/env.js";
import { hashscan } from "../lib/hashscan.js";
import { run } from "../lib/run.js";

const client = buildClient();
const ACCOUNTS = [
  ["USER", "user"],
  ["MERCHANT_PAPERLINE", "Paperline Office Supply"],
  ["MERCHANT_STACKHUB", "Stackhub Software"],
  ["MERCHANT_VOLTIX", "Voltix Electronics"],
];

async function createAccount(label) {
  // ECDSA (secp256k1) to match the operator — enables EVM-address aliasing on the account
  const privateKey = PrivateKey.generateECDSA();
  const resp = await new AccountCreateTransaction()
    .setKey(privateKey.publicKey)
    .setInitialBalance(new Hbar(10))
    .setAccountMemo(`${label} (testnet)`)
    .execute(client);
  // Receipt is enough: we only need the new account id.
  const receipt = await resp.getReceipt(client);
  const accountId = receipt.accountId.toString();
  console.log(`✅ ${label.padEnd(24)} → ${accountId}`);
  console.log(`   ${hashscan.account(accountId)}`);
  return { accountId, privateKey: privateKey.toStringRaw() };
}

async function main() {
  // Idempotent: re-running does not create new accounts and burn HBAR.
  const missing = ACCOUNTS.filter(([env]) => !process.env[`${env}_ID`]);
  if (!missing.length) {
    console.log("Accounts already in .env — skipping creation.");
    return;
  }
  const entries = {};
  for (const [env, label] of missing) {
    const a = await createAccount(label);
    entries[`${env}_ID`] = a.accountId;
    entries[`${env}_KEY`] = a.privateKey;
  }
  appendEnv(entries, "accounts created");
  console.log("\n📝 IDs + keys appended to .env");
}

await run(main, client);
