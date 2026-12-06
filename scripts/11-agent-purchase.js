// One purchase request through the gate on testnet, with no model. Exercises the same path the agent
// uses, so the network side can be checked before any model is involved.
//   npm run agent:purchase -- pens 1          within the mandate: purchased
//   npm run agent:purchase -- whiteboard 1    above the per-request limit: approval requested
//   npm run agent:purchase -- keyboard 1      merchant not in the mandate: refused by the gate
import { hashscan } from "../lib/hashscan.js";
import { HederaLedger } from "../agent/ledger-hedera.js";
import { startRun } from "../agent/toolbox.js";
import { loadCatalog } from "../agent/run.js";
import { MANDATE } from "../agent/mandate.js";

const [productId, qtyArg = "1"] = process.argv.slice(2);
const ledger = new HederaLedger();

async function main() {
  if (!productId) throw new Error("usage: npm run agent:purchase -- <product_id> [quantity]");
  const tb = await startRun({ ledger, catalog: loadCatalog(), history: await ledger.history(), policy: MANDATE });
  console.log("wallet at start:", tb.start);

  const r = await tb.call("purchase", { product_id: productId, quantity: Number(qtyArg) });
  const result = await tb.finish({ instruction: `manual: ${productId} x${qtyArg}`, model: "none (manual)" });

  console.log("\nresult:", r);
  const a = result.actions[0];
  if (a?.transfer_tx) console.log(`transfer: ${hashscan.tx(a.transfer_tx)}`);
  if (a?.schedule_id) {
    console.log(`schedule: ${hashscan.schedule(a.schedule_id)}`);
    console.log(`approve:  npm run agent:approve -- ${a.schedule_id}`);
  }
  console.log(`audit:    ${hashscan.topic(ledger.cfg.topicId)}`);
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
