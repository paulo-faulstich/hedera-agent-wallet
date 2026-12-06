// The user's side: granting, pausing or revoking the mandate, and answering an approval request.
// Used by scripts 10 and 12 and by the Wallet view (server.js). Each action is one transaction
// signed with the user's key, plus one event on the audit topic.
import crypto from "node:crypto";
import { AccountAllowanceApproveTransaction, ScheduleSignTransaction } from "@hiero-ledger/sdk";
import { readAllowanceUnits } from "./ledger-hedera.js";
import { MANDATE, toUnits } from "./mandate.js";

export const MANDATE_ACTIONS = Object.freeze({ grant: "granted", resume: "granted", pause: "paused", revoke: "revoked" });

// What the user agreed to, in a stable form. Its sha-256 goes on the audit topic with the grant,
// so anyone can later check that the limits the agent ran under are the ones the user granted.
export function mandateTerms({ budget, merchants = MANDATE.merchants, expiresAt, policy = MANDATE }) {
  return {
    version: policy.version,
    budget,
    per_request: policy.perRequest,
    daily: policy.daily,
    merchants: [...merchants],
    expires_at: expiresAt,
  };
}

export function termsHash(terms) {
  return crypto.createHash("sha256").update(JSON.stringify(terms)).digest("hex");
}

export async function setMandate(ledger, { action, budget, userKey, merchants = MANDATE.merchants, now = Date.now() }) {
  if (!MANDATE_ACTIONS[action]) throw new Error(`unknown action "${action}". Use grant N, pause, resume N or revoke.`);
  const amount = action === "pause" || action === "revoke" ? 0 : Number(budget ?? MANDATE.budget);
  if (!(amount >= 0)) throw new Error("amount must be a number of TUSD");

  const { user, agent, tokenId } = ledger.cfg;
  // An HTS allowance is a running total the spender can draw down, not a per-transaction cap.
  // Setting it to 0 is how a fungible-token allowance is paused or revoked.
  const tx = await new AccountAllowanceApproveTransaction()
    .approveTokenAllowance(tokenId, user, agent, toUnits(amount))
    .freezeWith(ledger.platform)
    .sign(userKey);
  const resp = await tx.execute(ledger.platform);
  await resp.getReceipt(ledger.platform);
  const txId = resp.transactionId.toString();

  const event = { event: "agent_mandate", action: MANDATE_ACTIONS[action], budget: amount, tx_id: txId };
  if (event.action === "granted") {
    const expiresAt = new Date(now + MANDATE.validDays * 86_400_000).toISOString();
    const terms = mandateTerms({ budget: amount, merchants, expiresAt });
    Object.assign(event, {
      merchants: terms.merchants,
      expires_at: expiresAt,
      limits: { per_request: terms.per_request, daily: terms.daily },
      mandate_version: terms.version,
      terms_sha256: termsHash(terms),
    });
  }
  await ledger.audit(event);
  return { action: event.action, budget: amount, txId, expiresAt: event.expires_at ?? null };
}

// The agent reads its budget from the mirror node, which trails consensus by a few seconds.
// Resolves true once the new allowance is visible there, false after about 30 s.
export async function waitForAllowance(cfg, budget, { tries = 15, everyMs = 2000 } = {}) {
  const target = toUnits(budget);
  for (let i = 0; i < tries; i++) {
    if ((await readAllowanceUnits(cfg)) === target) return true;
    await new Promise((r) => setTimeout(r, everyMs));
  }
  return false;
}

// Approval is a signature on the network, not a flag in a database.
export async function signApproval(ledger, { scheduleId, userKey }) {
  const tx = await new ScheduleSignTransaction().setScheduleId(scheduleId).freezeWith(ledger.platform).sign(userKey);
  const resp = await tx.execute(ledger.platform);
  let receipt;
  try {
    receipt = await resp.getReceipt(ledger.platform);
  } catch (err) {
    // Signing twice is harmless: the network executes a schedule once.
    if (err.status?.toString() === "SCHEDULE_ALREADY_EXECUTED") return { result: "already_executed", signTx: null, transferTx: null };
    throw err;
  }
  const transferTx = receipt.scheduledTransactionId?.toString() ?? null;
  await ledger.audit({ event: "agent_approval_resolved", schedule_id: scheduleId, result: "signed", transfer_tx: transferTx });
  return { result: "signed", signTx: resp.transactionId.toString(), transferTx };
}

// Declining moves nothing: without the user's signature the schedule never executes and expires.
export async function declineApproval(ledger, { scheduleId }) {
  await ledger.audit({ event: "agent_approval_resolved", schedule_id: scheduleId, result: "declined" });
  return { result: "declined" };
}
