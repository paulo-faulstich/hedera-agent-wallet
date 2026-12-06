// The user answers an approval request.
//   npm run agent:approve -- 0.0.12345             user signs: the scheduled payment executes
//   npm run agent:approve -- 0.0.12345 --decline   logged as declined; without the signature it never executes
//   npm run agent:approve                          the pending approval, if there is one
//   npm run agent:approve -- --decline              decline the pending approval
import { loadKey } from "../lib/client.js";
import { hashscan } from "../lib/hashscan.js";
import { HederaLedger } from "../agent/ledger-hedera.js";
import { signApproval, declineApproval } from "../agent/user.js";

const args = process.argv.slice(2);
const flag = args.includes("--decline") ? "--decline" : null;
let scheduleId = args.find((a) => a !== "--decline");
const ledger = new HederaLedger();

async function main() {
  if (!scheduleId) {
    // The mirror node trails consensus by a few seconds, so a request made just now may not show yet.
    let pendingApproval = null;
    for (let i = 0; i < 8 && !pendingApproval; i++) {
      if (i) await new Promise((r) => setTimeout(r, 2500));
      ({ pendingApproval } = await ledger.getWallet());
    }
    if (!pendingApproval) throw new Error("no pending approval. usage: npm run agent:approve -- [schedule_id] [--decline]");
    scheduleId = pendingApproval.schedule_id;
    console.log(`Pending approval: ${scheduleId} · ${pendingApproval.amount} TUSD to ${pendingApproval.merchant}`);
  }
  if (flag === "--decline") {
    await declineApproval(ledger, { scheduleId });
    console.log(`✅ ${scheduleId} declined. It cannot execute without the user's signature and will expire.`);
    return;
  }
  const r = await signApproval(ledger, { scheduleId, userKey: loadKey("USER_KEY") });
  if (r.result === "already_executed") {
    console.log(`✅ ${scheduleId} was already signed and executed. Nothing to do.`);
    return;
  }
  console.log(`✅ ${scheduleId} signed by the user`);
  console.log(`   sign:     ${hashscan.tx(r.signTx)}`);
  if (r.transferTx) console.log(`   transfer: ${hashscan.tx(r.transferTx)}`);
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
