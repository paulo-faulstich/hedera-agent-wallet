import { TopicMessageSubmitTransaction } from "@hiero-ledger/sdk";

// Platform events (deposits, withdrawals, refunds, KYC and freeze changes) go to the same HCS topic as
// the agent's events. Only the platform holds the topic's submit key.
export async function audit(client, payload) {
  const topicId = process.env.TOPIC_ID;
  if (!topicId) throw new Error("TOPIC_ID missing — run npm run create-topic first.");
  const resp = await new TopicMessageSubmitTransaction()
    .setTopicId(topicId)
    .setMessage(JSON.stringify({ ...payload, ts: new Date().toISOString() }))
    .execute(client);
  const receipt = await resp.getReceipt(client);
  return { txId: resp.transactionId.toString(), sequence: receipt.topicSequenceNumber.toString() };
}
