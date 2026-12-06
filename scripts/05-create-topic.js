import { TopicCreateTransaction } from "@hiero-ledger/sdk";
import { buildClient, operatorKey } from "../lib/client.js";
import { appendEnv } from "../lib/env.js";
import { hashscan } from "../lib/hashscan.js";
import { run } from "../lib/run.js";

const client = buildClient();

async function main() {
  if (process.env.TOPIC_ID) {
    console.log(`Topic already in .env — skipping. TOPIC_ID=${process.env.TOPIC_ID}`);
    return;
  }
  // submitKey restricts who can write. Only the platform submits: the agent cannot write its own audit trail.
  // HCS orders messages by consensus timestamp, so the log has one order everyone agrees on.
  const resp = await new TopicCreateTransaction()
    .setTopicMemo("Agent payments audit log")
    .setSubmitKey(operatorKey.publicKey)
    .execute(client);
  const receipt = await resp.getReceipt(client);
  const topicId = receipt.topicId.toString();
  console.log(`✅ Topic created: ${topicId}`);
  console.log(`   ${hashscan.topic(topicId)}`);
  appendEnv({ TOPIC_ID: topicId }, "audit topic created");
}

await run(main, client);
