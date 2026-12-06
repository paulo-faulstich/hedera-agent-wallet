// Onboards the user and the merchants: each associates TUSD (opt-in, signed by the account itself),
// then the platform grants KYC. Voltix associates but is never granted KYC, so it can never be paid in TUSD.
import { TokenAssociateTransaction, TokenGrantKycTransaction } from "@hiero-ledger/sdk";
import { buildClient, operatorKey, loadKey } from "../lib/client.js";
import { hashscan } from "../lib/hashscan.js";
import { run } from "../lib/run.js";

const client = buildClient();
const tokenId = process.env.TOKEN_ID;
const PARTIES = [
  ["USER", "user", true],
  ["MERCHANT_PAPERLINE", "paperline", true],
  ["MERCHANT_STACKHUB", "stackhub", true],
  ["MERCHANT_VOLTIX", "voltix", false],
];

async function associate(accountId, key, label) {
  try {
    // Hedera requires every account to opt in to an HTS token; the account itself must sign.
    const tx = await new TokenAssociateTransaction().setAccountId(accountId).setTokenIds([tokenId]).freezeWith(client).sign(key);
    await (await tx.execute(client)).getReceipt(client);
    console.log(`✅ ${label.padEnd(10)} associated`);
  } catch (err) {
    if (err.status?.toString() === "TOKEN_ALREADY_ASSOCIATED_TO_ACCOUNT") console.log(`✅ ${label.padEnd(10)} already associated`);
    else throw err;
  }
}

async function grantKyc(accountId, label) {
  // Signed by the KYC key (the platform). Without it the account can hold the association but not the token.
  const tx = await new TokenGrantKycTransaction().setAccountId(accountId).setTokenId(tokenId).freezeWith(client).sign(operatorKey);
  await (await tx.execute(client)).getReceipt(client);
  console.log(`   ${label.padEnd(10)} KYC granted`);
}

async function main() {
  if (!tokenId) throw new Error("TOKEN_ID missing — run npm run create-token first.");
  for (const [env, label, kyc] of PARTIES) {
    const id = process.env[`${env}_ID`];
    await associate(id, loadKey(`${env}_KEY`), label);
    if (kyc) await grantKyc(id, label);
    else console.log(`   ${label.padEnd(10)} no KYC (on purpose)`);
    console.log(`   ${hashscan.account(id)}`);
  }
}

await run(main, client);
