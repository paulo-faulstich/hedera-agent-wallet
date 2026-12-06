// A simulated deposit: the platform mints TUSD and sends it to the user. Logged on the audit topic.
//   npm run deposit -- 250
import { buildClient } from "../lib/client.js";
import { hashscan } from "../lib/hashscan.js";
import { run } from "../lib/run.js";
import { deposit } from "../agent/platform.js";
import { SYMBOL } from "../agent/mandate.js";

const client = buildClient();

await run(async () => {
  const r = await deposit(client, process.argv[2] ?? 250);
  console.log(`✅ deposit: ${r.amount} ${SYMBOL} minted and sent to ${process.env.USER_ID}`);
  console.log(`   mint:     ${hashscan.tx(r.mintTx)}`);
  console.log(`   transfer: ${hashscan.tx(r.transferTx)}`);
}, client);
