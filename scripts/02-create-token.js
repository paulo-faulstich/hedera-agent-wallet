// Creates TUSD, a tokenized test dollar. The platform is the treasury and holds four keys:
//   supply      mint on deposit, burn on withdrawal
//   KYC         only KYC-granted accounts can hold or receive TUSD
//   freeze      a frozen account can neither send nor receive TUSD
//   fee schedule  the 1% network fee (step 03)
// No admin, wipe or pause key: those powers can never be added later.
import { TokenCreateTransaction, TokenType, TokenSupplyType, Hbar } from "@hiero-ledger/sdk";
import { buildClient, operatorKey } from "../lib/client.js";
import { appendEnv } from "../lib/env.js";
import { hashscan } from "../lib/hashscan.js";
import { run } from "../lib/run.js";
import { DECIMALS, SYMBOL } from "../agent/mandate.js";

const client = buildClient();

async function main() {
  if (process.env.TOKEN_ID) {
    console.log(`Token already in .env — skipping. TOKEN_ID=${process.env.TOKEN_ID}`);
    return;
  }
  const resp = await new TokenCreateTransaction()
    .setTokenName("Test USD")
    .setTokenSymbol(SYMBOL)
    .setTokenType(TokenType.FungibleCommon)
    // Infinite supply with a supply key: TUSD is minted when a user deposits and burned when they withdraw.
    .setSupplyType(TokenSupplyType.Infinite)
    .setDecimals(DECIMALS) // 2 decimals: 1 unit is one cent
    .setInitialSupply(0)
    .setTreasuryAccountId(process.env.OPERATOR_ID)
    .setSupplyKey(operatorKey.publicKey)
    // With a KYC key set, an associated account starts without KYC and cannot receive TUSD until granted.
    .setKycKey(operatorKey.publicKey)
    // freezeDefault false: accounts start unfrozen; the freeze key can still freeze one later.
    .setFreezeKey(operatorKey.publicKey)
    .setFreezeDefault(false)
    .setFeeScheduleKey(operatorKey.publicKey)
    .setTokenMemo("Tokenized test dollar for the agent wallet prototype. Testnet only, no value.")
    // Token creation is priced in USD and each key adds to it; at testnet HBAR prices it costs more
    // than the client's 20 HBAR cap. The cap is a ceiling: only the real fee is charged.
    .setMaxTransactionFee(new Hbar(100))
    .execute(client);
  const receipt = await resp.getReceipt(client);
  const tokenId = receipt.tokenId.toString();

  console.log(`✅ TUSD created: ${tokenId} (treasury ${process.env.OPERATOR_ID})`);
  console.log(`   tx: ${resp.transactionId.toString()}`);
  console.log(`   ${hashscan.token(tokenId)}`);
  appendEnv({ TOKEN_ID: tokenId }, "TUSD created");
}

await run(main, client);
