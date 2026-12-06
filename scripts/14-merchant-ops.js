// Merchant and platform operations, each logged on the audit topic.
//   npm run merchant -- refund paperline 6.50 damaged on arrival   the merchant refunds the user (signed by the merchant)
//   npm run merchant -- freeze stackhub                             the platform freezes a merchant (risk flag)
//   npm run merchant -- unfreeze stackhub
import { buildClient } from "../lib/client.js";
import { hashscan } from "../lib/hashscan.js";
import { run } from "../lib/run.js";
import { refund, setMerchantFrozen } from "../agent/platform.js";
import { SYMBOL } from "../agent/mandate.js";

const client = buildClient();
const [op, merchant, amount, ...reason] = process.argv.slice(2);

await run(async () => {
  if (op === "refund") {
    const r = await refund(client, { merchant, amount, reason: reason.join(" ") || null });
    console.log(`✅ ${merchant} refunded ${r.amount} ${SYMBOL}`);
    console.log(`   ${hashscan.tx(r.transferTx)}`);
  } else if (op === "freeze" || op === "unfreeze") {
    const r = await setMerchantFrozen(client, { merchant, frozen: op === "freeze" });
    console.log(`✅ ${merchant} ${r.frozen ? "frozen" : "unfrozen"}`);
    console.log(`   ${hashscan.tx(r.txId)}`);
  } else {
    throw new Error("usage: npm run merchant -- refund <merchant> <amount> [reason] | freeze <merchant> | unfreeze <merchant>");
  }
}, client);
