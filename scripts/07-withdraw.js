// A simulated withdrawal: the user returns TUSD to the treasury and the platform burns it. Logged on the audit topic.
//   npm run withdraw -- 20
import { buildClient } from "../lib/client.js";
import { hashscan } from "../lib/hashscan.js";
import { run } from "../lib/run.js";
import { withdraw } from "../agent/platform.js";
import { SYMBOL } from "../agent/mandate.js";

const client = buildClient();

await run(async () => {
  const r = await withdraw(client, process.argv[2] ?? 20);
  console.log(`✅ withdrawal: ${r.amount} ${SYMBOL} returned and burned`);
  console.log(`   transfer: ${hashscan.tx(r.transferTx)}`);
  console.log(`   burn:     ${hashscan.tx(r.burnTx)}`);
}, client);
