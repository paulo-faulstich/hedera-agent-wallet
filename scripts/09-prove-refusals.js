// Proves on testnet the five things the design takes for granted, so the simulated ledger used by the
// evals does not assume anything the network does not actually do:
//   1. The agent cannot move more than the mandate's allowance.   -> AMOUNT_EXCEEDS_ALLOWANCE
//   2. The agent cannot receive TUSD.                              -> TOKEN_NOT_ASSOCIATED_TO_ACCOUNT
//   3. The agent cannot write to the audit topic.                  -> INVALID_SIGNATURE
//   4. A merchant without KYC cannot be paid.                      -> ACCOUNT_KYC_NOT_GRANTED_FOR_TOKEN
//   5. A frozen merchant cannot be paid, even inside the mandate.  -> ACCOUNT_FROZEN_FOR_TOKEN
// Run it before granting the mandate: it sets the allowance to 1 TUSD and back to 0, and unfreezes Stackhub at the end.
import {
  AccountAllowanceApproveTransaction,
  TransferTransaction,
  TopicMessageSubmitTransaction,
  TokenFreezeTransaction,
  TokenUnfreezeTransaction,
} from "@hiero-ledger/sdk";
import { buildClient, operatorKey, loadKey } from "../lib/client.js";
import { hashscan } from "../lib/hashscan.js";
import { agentConfig, buildAgentClient } from "../agent/ledger-hedera.js";
import { toUnits } from "../agent/mandate.js";

const platform = buildClient();
const agentClient = buildAgentClient();
const cfg = agentConfig();
const userKey = loadKey("USER_KEY");
const { paperline, stackhub, voltix } = cfg.merchants;
const results = [];

async function setAllowance(amount) {
  const tx = await new AccountAllowanceApproveTransaction()
    .approveTokenAllowance(cfg.tokenId, cfg.user, cfg.agent, toUnits(amount))
    .freezeWith(platform)
    .sign(userKey);
  await (await tx.execute(platform)).getReceipt(platform);
}

async function setFrozen(accountId, frozen) {
  const T = frozen ? TokenFreezeTransaction : TokenUnfreezeTransaction;
  const tx = await new T().setAccountId(accountId).setTokenId(cfg.tokenId).freezeWith(platform).sign(operatorKey);
  await (await tx.execute(platform)).getReceipt(platform);
}

async function expectRefusal(label, expected, fn) {
  let resp;
  try {
    resp = await fn();
    await resp.getReceipt(resp.client ?? platform);
    console.log(`❌ ${label}: the network accepted it (expected ${expected})`);
    process.exitCode = 1;
    results.push({ label, status: "ACCEPTED" });
  } catch (err) {
    const status = err.status ? err.status.toString() : err.message;
    const txId = (err.transactionId ?? resp?.transactionId)?.toString();
    const ok = status === expected;
    console.log(`${ok ? "✅" : "❌"} ${label}: ${status}`);
    if (txId) console.log(`   ${hashscan.tx(txId)}`);
    if (!ok) process.exitCode = 1;
    results.push({ label, status, txId });
  }
}

const agentPays = (to, amount) => async () => {
  const r = await new TransferTransaction()
    .addApprovedTokenTransfer(cfg.tokenId, cfg.user, -toUnits(amount))
    .addTokenTransfer(cfg.tokenId, to, toUnits(amount))
    .execute(agentClient);
  r.client = agentClient;
  return r;
};

async function main() {
  console.log(`agent ${cfg.agent} · user ${cfg.user} · token ${cfg.tokenId}\n`);
  await setAllowance(1);
  console.log("allowance user → agent set to 1 TUSD (temporary)\n");

  await expectRefusal("1. agent moves 2 TUSD on a 1 TUSD allowance", "AMOUNT_EXCEEDS_ALLOWANCE", agentPays(paperline, 2));

  await expectRefusal("2. platform sends 1 TUSD to the agent", "TOKEN_NOT_ASSOCIATED_TO_ACCOUNT", () =>
    new TransferTransaction()
      .addTokenTransfer(cfg.tokenId, process.env.OPERATOR_ID, -toUnits(1))
      .addTokenTransfer(cfg.tokenId, cfg.agent, toUnits(1))
      .execute(platform),
  );

  await expectRefusal("3. agent writes to the audit topic", "INVALID_SIGNATURE", async () => {
    const r = await new TopicMessageSubmitTransaction()
      .setTopicId(cfg.topicId)
      .setMessage(JSON.stringify({ event: "agent_forged", note: "should never land" }))
      .execute(agentClient);
    r.client = agentClient;
    return r;
  });

  await expectRefusal("4. agent pays Voltix, which has no KYC", "ACCOUNT_KYC_NOT_GRANTED_FOR_TOKEN", agentPays(voltix, 0.5));

  await setFrozen(stackhub, true);
  console.log("\nStackhub frozen (temporary)");
  await expectRefusal("5. agent pays frozen Stackhub inside the allowance", "ACCOUNT_FROZEN_FOR_TOKEN", agentPays(stackhub, 0.5));
  await setFrozen(stackhub, false);
  console.log("Stackhub unfrozen");

  await setAllowance(0);
  console.log("\nallowance user → agent set back to 0. Grant the mandate with: npm run agent:mandate -- grant 100");
  console.log("\nSummary for docs/agent-wallet.md:");
  for (const r of results) console.log(`  ${r.label} → ${r.status}${r.txId ? `  ${hashscan.tx(r.txId)}` : ""}`);
}

try {
  await main();
} catch (err) {
  console.error("❌ Error:", err.message);
  if (err.transactionId) console.error("Transaction ID:", err.transactionId.toString());
  process.exitCode = 1;
} finally {
  platform.close();
  agentClient.close();
}
