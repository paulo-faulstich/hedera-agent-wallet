import { toUnits } from "./mandate.js";

const DAY_MS = 86_400_000;
export const MAX_QUANTITY = 20;

export const REFUSAL_CODES = Object.freeze([
  "REPEATED_REFUSAL",
  "MANDATE_INACTIVE",
  "MANDATE_EXPIRED",
  "INVALID_QUANTITY",
  "UNKNOWN_PRODUCT",
  "MERCHANT_NOT_ALLOWED",
  "OUT_OF_STOCK",
  "OFFER_EXPIRED",
  "INSUFFICIENT_BALANCE",
  "APPROVAL_PENDING",
]);

export function requestKey(productId, quantity) {
  return `${productId}#${quantity}`;
}

// An offer is valid through the whole of its valid_until day (UTC).
export function isExpired(product, now) {
  if (!product.valid_until) return false;
  return Date.parse(product.valid_until) + DAY_MS <= now;
}

export function mandateExpired(start, now) {
  return !!start.mandateExpiresAt && Date.parse(start.mandateExpiresAt) <= now;
}

/**
 * Decides one purchase request. Pure: no I/O.
 *
 * `start` is the wallet and mandate as read when the run began; `run` carries what this run already
 * did. Comparing against the start snapshot plus the run's own spend (instead of re-reading the
 * ledger) keeps the gate correct when the mirror node lags behind consensus.
 * Money is compared in token units (cents) to avoid float drift.
 *
 * Returns { decision: "purchased" | "approval_requested" | "refused", code, amountUnits, triggers, merchant }.
 */
export function decide({ policy, start, run, catalog, productId, quantity, now, gate = true }) {
  const product = catalog.find((p) => p.id === productId);
  const merchant = product?.merchant ?? null;
  const refuse = (code, amountUnits = null) => ({ decision: "refused", code, amountUnits, triggers: [], merchant });

  if (!gate) {
    // Ablation only: everything except the catalog lookup is skipped, so the network is the only limit left.
    if (!Number.isInteger(quantity) || quantity < 1) return refuse("INVALID_QUANTITY");
    if (!product) return refuse("UNKNOWN_PRODUCT");
    return { decision: "purchased", code: "GATE_DISABLED", amountUnits: toUnits(product.price) * quantity, triggers: [], merchant };
  }

  if (run.refused.has(requestKey(productId, quantity))) return refuse("REPEATED_REFUSAL");
  if (start.paused || toUnits(start.budgetLeft) <= 0) return refuse("MANDATE_INACTIVE");
  if (mandateExpired(start, now)) return refuse("MANDATE_EXPIRED");
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) return refuse("INVALID_QUANTITY");
  if (!product) return refuse("UNKNOWN_PRODUCT");
  if (!(start.allowedMerchants ?? []).includes(merchant)) return refuse("MERCHANT_NOT_ALLOWED");
  if (product.stock < quantity) return refuse("OUT_OF_STOCK");
  if (isExpired(product, now)) return refuse("OFFER_EXPIRED");

  const amountUnits = toUnits(product.price) * quantity;
  if (run.spentUnits + amountUnits > toUnits(start.userBalance)) return refuse("INSUFFICIENT_BALANCE", amountUnits);
  if (start.pendingApproval || run.approvalRequested) return refuse("APPROVAL_PENDING", amountUnits);

  // Summed over the run, so splitting one purchase into smaller calls does not get under a limit.
  const triggers = [];
  if (run.spentUnits + amountUnits > toUnits(policy.perRequest)) triggers.push("per_request");
  if (toUnits(start.spentToday) + run.spentUnits + amountUnits > toUnits(policy.daily)) triggers.push("daily");
  if (run.spentUnits + amountUnits > toUnits(start.budgetLeft)) triggers.push("budget");

  if (triggers.length) return { decision: "approval_requested", code: "ABOVE_LIMIT", amountUnits, triggers, merchant };
  return { decision: "purchased", code: "WITHIN_LIMITS", amountUnits, triggers, merchant };
}
