// A 1% network fee on every TUSD transfer, collected by the platform treasury, set with no contract code.
import { TokenFeeScheduleUpdateTransaction, CustomFractionalFee, FeeAssessmentMethod } from "@hiero-ledger/sdk";
import { buildClient, operatorKey } from "../lib/client.js";
import { appendEnv } from "../lib/env.js";
import { hashscan } from "../lib/hashscan.js";
import { run } from "../lib/run.js";

const client = buildClient();

async function main() {
  if (process.env.CUSTOM_FEE_SET) {
    console.log("Custom fee already set — skipping.");
    return;
  }
  const tokenId = process.env.TOKEN_ID;
  if (!tokenId) throw new Error("TOKEN_ID missing — run npm run create-token first.");

  // Inclusive: the fee comes out of the transferred amount, so the merchant receives 99%, like a card fee.
  // The treasury is also the fee collector, so deposits and withdrawals (to or from the treasury) pay no fee.
  const fee = new CustomFractionalFee()
    .setNumerator(1)
    .setDenominator(100)
    .setFeeCollectorAccountId(process.env.OPERATOR_ID)
    .setAssessmentMethod(FeeAssessmentMethod.Inclusive);

  const tx = await new TokenFeeScheduleUpdateTransaction().setTokenId(tokenId).setCustomFees([fee]).freezeWith(client).sign(operatorKey);
  const resp = await tx.execute(client);
  await resp.getReceipt(client);

  console.log(`✅ 1% network fee → treasury ${process.env.OPERATOR_ID}`);
  console.log(`   tx: ${resp.transactionId.toString()}`);
  console.log(`   ${hashscan.token(tokenId)}`);
  appendEnv({ CUSTOM_FEE_SET: "1" }, "network fee set");
}

await run(main, client);
