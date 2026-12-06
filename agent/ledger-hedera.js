import {
  Client,
  TransferTransaction,
  ScheduleCreateTransaction,
  TopicMessageSubmitTransaction,
  MirrorNodeTokenBalanceQuery,
  Timestamp,
} from "@hiero-ledger/sdk";
import { buildClient, loadKey } from "../lib/client.js";
import { MIRROR_NODE } from "../lib/hashscan.js";
import { fromUnits } from "./mandate.js";
import { deriveState } from "./audit-state.js";

// Merchant id in the catalog -> Hedera account, from .env.
export function merchantAccounts() {
  return {
    paperline: process.env.MERCHANT_PAPERLINE_ID,
    stackhub: process.env.MERCHANT_STACKHUB_ID,
    voltix: process.env.MERCHANT_VOLTIX_ID,
  };
}

export function agentConfig() {
  const cfg = {
    user: process.env.USER_ID,
    agent: process.env.AGENT_ID,
    tokenId: process.env.TOKEN_ID,
    topicId: process.env.TOPIC_ID,
    merchants: merchantAccounts(),
  };
  const missing = ["user", "agent", "tokenId", "topicId"].filter((k) => !cfg[k]);
  if (missing.length) throw new Error(`Missing in .env: ${missing.join(", ")}. Run the setup scripts and npm run agent:create first.`);
  return cfg;
}

// The agent signs and pays with its own key. It never holds the user's key or the platform's.
export function buildAgentClient() {
  return Client.forTestnet().setOperator(process.env.AGENT_ID, loadKey("AGENT_KEY"));
}

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`mirror node ${res.status} for ${url}`);
  return res.json();
}

export async function readAuditEvents(topicId) {
  const out = [];
  let url = `${MIRROR_NODE}/api/v1/topics/${topicId}/messages?limit=100&order=asc`;
  while (url) {
    const page = await getJson(url);
    for (const m of page.messages ?? []) {
      try {
        const payload = JSON.parse(Buffer.from(m.message, "base64").toString("utf8"));
        out.push({ ...payload, consensus_ms: Math.round(parseFloat(m.consensus_timestamp) * 1000) });
      } catch {
        // not JSON: ignore
      }
    }
    url = page.links?.next ? `${MIRROR_NODE}${page.links.next}` : null;
  }
  return out;
}

/** Remaining allowance user -> agent for TUSD, in token units, from the mirror node. */
export async function readAllowanceUnits({ user, agent, tokenId }) {
  const j = await getJson(`${MIRROR_NODE}/api/v1/accounts/${user}/allowances/tokens?spender.id=${agent}&token.id=${tokenId}`);
  const a = (j.allowances ?? []).find((x) => x.spender === agent && x.token_id === tokenId);
  return a ? Number(a.amount) : 0;
}

/**
 * Same interface as SimLedger, on Hedera testnet. Reads come from the mirror node (a few seconds
 * behind consensus), so the gate works from the snapshot taken at the start of the run.
 */
export class HederaLedger {
  constructor() {
    this.cfg = agentConfig();
    this.platform = buildClient();
    this.agentClient = buildAgentClient();
  }

  close() {
    this.platform.close();
    this.agentClient.close();
  }

  payee(merchant) {
    const account = this.cfg.merchants[merchant];
    if (!account) throw Object.assign(new Error(`no account for merchant ${merchant}`), { status: "UNKNOWN_MERCHANT_ACCOUNT" });
    return account;
  }

  async state(now = Date.now()) {
    const events = await readAuditEvents(this.cfg.topicId);
    return deriveState(events, { now, agent: this.cfg.agent });
  }

  async getWallet(now = Date.now()) {
    const [{ balance }, allowanceUnits, s] = await Promise.all([
      new MirrorNodeTokenBalanceQuery().setAccountId(this.cfg.user).setTokenId(this.cfg.tokenId).execute(this.platform),
      readAllowanceUnits(this.cfg),
      this.state(now),
    ]);
    return {
      userBalance: fromUnits(balance.toString()),
      budgetLeft: fromUnits(allowanceUnits),
      spentToday: s.spentToday,
      paused: s.paused,
      pendingApproval: s.pendingApproval,
      allowedMerchants: s.allowedMerchants,
      mandateExpiresAt: s.mandateExpiresAt,
    };
  }

  async history(now = Date.now()) {
    return (await this.state(now)).history;
  }

  // Approved transfer: the agent moves the user's TUSD under the allowance. The agent must be the
  // payer of this transaction, otherwise the network answers SPENDER_DOES_NOT_HAVE_ALLOWANCE.
  async purchase({ merchant, amountUnits, memo }) {
    const { user, tokenId } = this.cfg;
    const resp = await new TransferTransaction()
      .addApprovedTokenTransfer(tokenId, user, -amountUnits)
      .addTokenTransfer(tokenId, this.payee(merchant), amountUnits)
      .setTransactionMemo(memo.slice(0, 100))
      .execute(this.agentClient);
    await resp.getReceipt(this.agentClient);
    return { txId: resp.transactionId.toString() };
  }

  // Above a limit: a plain user -> merchant transfer wrapped in a schedule. It needs the user's
  // signature, which the agent does not have, so it executes only if the user signs before expiry.
  async requestApproval({ merchant, amountUnits, memo, expiresAt }) {
    const { user, tokenId } = this.cfg;
    const inner = new TransferTransaction()
      .addTokenTransfer(tokenId, user, -amountUnits)
      .addTokenTransfer(tokenId, this.payee(merchant), amountUnits);
    const resp = await new ScheduleCreateTransaction()
      .setScheduledTransaction(inner)
      .setScheduleMemo(memo.slice(0, 100))
      .setExpirationTime(Timestamp.fromDate(expiresAt))
      .setWaitForExpiry(false)
      .execute(this.agentClient);
    const receipt = await resp.getReceipt(this.agentClient);
    return { scheduleId: receipt.scheduleId.toString(), txId: resp.transactionId.toString() };
  }

  // The platform writes the audit log (it holds the topic's submit key). The agent cannot.
  async audit(event) {
    const payload = { ...event, agent: this.cfg.agent, user: this.cfg.user, ts: new Date().toISOString() };
    const resp = await new TopicMessageSubmitTransaction()
      .setTopicId(this.cfg.topicId)
      .setMessage(JSON.stringify(payload))
      .execute(this.platform);
    await resp.getReceipt(this.platform);
    return { txId: resp.transactionId.toString() };
  }
}
