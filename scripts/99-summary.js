import "../lib/client.js"; // side effect: loads dotenv
import { hashscan } from "../lib/hashscan.js";

const rows = [
  ["Platform (treasury)", process.env.OPERATOR_ID, hashscan.account],
  ["User", process.env.USER_ID, hashscan.account],
  ["Agent", process.env.AGENT_ID, hashscan.account],
  ["Paperline", process.env.MERCHANT_PAPERLINE_ID, hashscan.account],
  ["Stackhub", process.env.MERCHANT_STACKHUB_ID, hashscan.account],
  ["Voltix (no KYC)", process.env.MERCHANT_VOLTIX_ID, hashscan.account],
  ["Token (TUSD)", process.env.TOKEN_ID, hashscan.token],
  ["Audit topic", process.env.TOPIC_ID, hashscan.topic],
];

console.log("\nAgent wallet prototype — testnet summary\n");
console.log("─".repeat(78));
for (const [label, id, link] of rows) {
  if (!id) continue;
  console.log(`${label.padEnd(20)} ${id}`);
  console.log(`${" ".repeat(20)} ${link(id)}\n`);
}
console.log("─".repeat(78));
console.log("Mirror node base: https://testnet.mirrornode.hedera.com/api/v1");
