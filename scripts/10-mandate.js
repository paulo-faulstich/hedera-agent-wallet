// The user's side of the mandate. Every change is one transaction signed by the user and one
// agent_mandate event on the audit topic. A grant also logs the merchants, the expiry and the sha-256 of the terms.
//   npm run agent:mandate -- grant 100     budget (allowance) 100 TUSD, default merchants, 30-day expiry
//   npm run agent:mandate -- pause         allowance to 0, agent stops
//   npm run agent:mandate -- resume 60     allowance back to 60 TUSD
//   npm run agent:mandate -- revoke        allowance to 0, mandate ended
import { loadKey } from "../lib/client.js";
import { hashscan } from "../lib/hashscan.js";
import { HederaLedger } from "../agent/ledger-hedera.js";
import { setMandate, waitForAllowance } from "../agent/user.js";
import { SYMBOL } from "../agent/mandate.js";

const [action = "grant", amountArg] = process.argv.slice(2);
const ledger = new HederaLedger();

async function main() {
  const m = await setMandate(ledger, { action, budget: amountArg, userKey: loadKey("USER_KEY") });
  console.log(`✅ mandate ${m.action}: budget ${m.budget} ${SYMBOL} for agent ${ledger.cfg.agent}${m.expiresAt ? `, expires ${m.expiresAt}` : ""}`);
  console.log(`   ${hashscan.tx(m.txId)}`);
  // Wait until the new allowance is visible on the mirror node, so a run started right after this sees it.
  if (await waitForAllowance(ledger.cfg, m.budget)) console.log("   visible on the mirror node");
  else console.log("   ⚠️ not yet visible on the mirror node after 30 s; wait a moment before running the agent");
}

try {
  await main();
} catch (err) {
  console.error("❌ Error:", err.message);
  if (err.transactionId) console.error("Transaction ID:", err.transactionId.toString());
  process.exitCode = 1;
} finally {
  ledger.close();
}
