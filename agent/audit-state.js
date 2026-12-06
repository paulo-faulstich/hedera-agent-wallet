import { toUnits, fromUnits } from "./mandate.js";

/**
 * Rebuilds the agent's state from the HCS audit events alone: the mandate (status, merchants,
 * expiry), TUSD spent today (UTC), the pending approval and the agent's purchases. The audit log is
 * the state: the server keeps no database of its own. Pure, so it is unit-tested.
 *
 * `events` are decoded topic messages with `consensus_ms` added.
 */
export function deriveState(events, { now, agent }) {
  const d = new Date(now);
  const dayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const mine = events
    .filter((e) => typeof e.event === "string" && e.event.startsWith("agent_") && (!agent || e.agent === agent))
    .sort((a, b) => a.consensus_ms - b.consensus_ms);

  let paused = false;
  let allowedMerchants = [];
  let mandateExpiresAt = null;
  let spentTodayUnits = 0;
  const requested = new Map();
  const resolved = new Set();
  const history = [];

  for (const e of mine) {
    if (e.event === "agent_mandate") {
      paused = e.action === "paused" || e.action === "revoked";
      if (e.action === "granted") {
        allowedMerchants = e.merchants ?? [];
        mandateExpiresAt = e.expires_at ?? null;
      }
      if (e.action === "revoked") {
        allowedMerchants = [];
        mandateExpiresAt = null;
      }
    }
    if (e.event === "agent_purchase") {
      if (e.consensus_ms >= dayStart) spentTodayUnits += toUnits(e.amount);
      history.push({
        date: new Date(e.consensus_ms).toISOString().slice(0, 10),
        product_id: e.product_id,
        merchant: e.merchant,
        quantity: e.quantity,
        amount: e.amount,
        note: "",
      });
    }
    if (e.event === "agent_approval_requested") requested.set(e.schedule_id, e);
    if (e.event === "agent_approval_resolved") resolved.add(e.schedule_id);
  }

  const open = [...requested.values()].filter((r) => !resolved.has(r.schedule_id) && Date.parse(r.expires_at) > now);
  const last = open.at(-1);
  return {
    paused,
    allowedMerchants,
    mandateExpiresAt,
    spentToday: fromUnits(spentTodayUnits),
    pendingApproval: last
      ? {
          schedule_id: last.schedule_id,
          product_id: last.product_id,
          merchant: last.merchant,
          quantity: last.quantity ?? 1,
          amount: last.amount,
          expires_at: last.expires_at,
          triggers: last.triggers ?? [],
        }
      : null,
    history,
  };
}

/**
 * The mandate as the user sees it, from the same events: status, the budget last granted, the
 * merchants, the expiry and what a resume would restore. Pausing sets the allowance to zero on the
 * network, so the amount that was left is recovered here from the last grant and the purchases after it.
 */
export function mandateInfo(events, { agent } = {}) {
  const mine = events
    .filter((e) => (e.event === "agent_mandate" || e.event === "agent_purchase") && (!agent || e.agent === agent))
    .sort((a, b) => a.consensus_ms - b.consensus_ms);

  let status = "none";
  let budget = 0;
  let left = 0;
  let since = null;
  let merchants = [];
  let expiresAt = null;
  for (const e of mine) {
    if (e.event === "agent_purchase") {
      if (status === "active") left = Math.max(0, fromUnits(toUnits(left) - toUnits(e.amount)));
      continue;
    }
    since = e.consensus_ms;
    if (e.action === "granted") {
      status = "active";
      budget = Number(e.budget) || 0;
      left = budget;
      merchants = e.merchants ?? [];
      expiresAt = e.expires_at ?? null;
    } else if (e.action === "paused") {
      status = "paused";
    } else if (e.action === "revoked") {
      status = "revoked";
      budget = 0;
      left = 0;
      merchants = [];
      expiresAt = null;
    }
  }
  return { status, budget, resumeBudget: status === "paused" ? left : 0, since, merchants, expiresAt };
}
