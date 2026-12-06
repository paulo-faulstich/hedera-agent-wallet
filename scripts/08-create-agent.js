import { PrivateKey, AccountCreateTransaction, Hbar } from "@hiero-ledger/sdk";
import { buildClient } from "../lib/client.js";
import { appendEnv } from "../lib/env.js";
import { hashscan } from "../lib/hashscan.js";
import { run } from "../lib/run.js";

const client = buildClient();

async function main() {
  if (process.env.AGENT_ID) {
    console.log(`Agent already in .env — skipping. AGENT_ID=${process.env.AGENT_ID}`);
    return;
  }
  const key = PrivateKey.generateECDSA();

  // Zero automatic associations and no association with TUSD, ever: the network rejects any TUSD sent
  // to this account, so the agent can move the user's TUSD under the mandate but can never hold it or pay itself.
  // The 5 HBAR are its own network-fee budget.
  const resp = await new AccountCreateTransaction()
    .setKey(key.publicKey)
    .setInitialBalance(new Hbar(5))
    .setMaxAutomaticTokenAssociations(0)
    .setAccountMemo("Shopping agent (testnet)")
    .execute(client);
  const receipt = await resp.getReceipt(client);
  const agentId = receipt.accountId.toString();

  appendEnv({ AGENT_ID: agentId, AGENT_KEY: key.toStringRaw() }, "shopping agent created");
  console.log(`✅ agent → ${agentId}`);
  console.log(`   ${hashscan.account(agentId)}`);
}

await run(main, client);
