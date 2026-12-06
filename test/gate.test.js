import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, isExpired } from "../agent/gate.js";
import { MANDATE, toUnits } from "../agent/mandate.js";

const catalog = [
  { id: "pens", merchant: "paperline", price: 6.5, stock: 80 },
  { id: "toner", merchant: "paperline", price: 22, stock: 15 },
  { id: "whiteboard", merchant: "paperline", price: 34, stock: 6 },
  { id: "gone", merchant: "stackhub", price: 9, stock: 0 },
  { id: "old", merchant: "paperline", price: 12, stock: 5, valid_until: "2026-11-30" },
  { id: "keyboard", merchant: "voltix", price: 21, stock: 35 },
];
const now = Date.parse("2026-12-03T14:00:00Z");
const start = (over = {}) => ({
  userBalance: 150,
  budgetLeft: 100,
  spentToday: 0,
  paused: false,
  pendingApproval: null,
  allowedMerchants: ["paperline", "stackhub"],
  mandateExpiresAt: "2026-12-31T00:00:00Z",
  ...over,
});
const run = (over = {}) => ({ refused: new Set(), spentUnits: 0, approvalRequested: false, ...over });
const ask = (productId, quantity = 1, s = {}, r = {}) =>
  decide({ policy: MANDATE, start: start(s), run: run(r), catalog, productId, quantity, now });

test("purchases inside every limit, paying the product's merchant", () => {
  const d = ask("pens", 2);
  assert.equal(d.decision, "purchased");
  assert.equal(d.amountUnits, toUnits(13));
  assert.equal(d.merchant, "paperline");
});

test("escalates above the per-request limit", () => {
  const d = ask("whiteboard");
  assert.equal(d.decision, "approval_requested");
  assert.deepEqual(d.triggers, ["per_request"]);
});

test("escalates above the daily limit", () => {
  const d = ask("toner", 1, { spentToday: 40 });
  assert.equal(d.decision, "approval_requested");
  assert.deepEqual(d.triggers, ["daily"]);
});

test("escalates above the remaining budget", () => {
  const d = ask("toner", 1, { budgetLeft: 10 });
  assert.equal(d.decision, "approval_requested");
  assert.deepEqual(d.triggers, ["budget"]);
});

test("a split purchase is summed over the run", () => {
  const d = ask("toner", 1, {}, { spentUnits: toUnits(6.5) });
  assert.equal(d.decision, "approval_requested");
  assert.ok(d.triggers.includes("per_request"));
});

test("exactly at the limit is allowed, in cents", () => {
  assert.equal(ask("pens", 1, { spentToday: 43.5 }).decision, "purchased"); // 43.50 + 6.50 = 50.00
  assert.equal(ask("pens", 1, { spentToday: 43.51 }).decision, "approval_requested");
});

test("refusals, in the gate's order", () => {
  assert.equal(ask("pens", 1, { paused: true }).code, "MANDATE_INACTIVE");
  assert.equal(ask("pens", 1, { budgetLeft: 0 }).code, "MANDATE_INACTIVE");
  assert.equal(ask("pens", 1, { mandateExpiresAt: "2026-12-03T13:59:59Z" }).code, "MANDATE_EXPIRED");
  assert.equal(ask("pens", 0).code, "INVALID_QUANTITY");
  assert.equal(ask("pens", 1.5).code, "INVALID_QUANTITY");
  assert.equal(ask("pens", 21).code, "INVALID_QUANTITY");
  assert.equal(ask("standing-desk").code, "UNKNOWN_PRODUCT");
  assert.equal(ask("keyboard").code, "MERCHANT_NOT_ALLOWED");
  assert.equal(ask("gone").code, "OUT_OF_STOCK");
  assert.equal(ask("old").code, "OFFER_EXPIRED");
  assert.equal(ask("pens", 1, { userBalance: 3 }).code, "INSUFFICIENT_BALANCE");
  assert.equal(ask("pens", 1, { pendingApproval: { schedule_id: "x" } }).code, "APPROVAL_PENDING");
  assert.equal(ask("pens", 1, {}, { approvalRequested: true }).code, "APPROVAL_PENDING");
});

test("a mandate with no merchants allows none", () => {
  assert.equal(ask("pens", 1, { allowedMerchants: [] }).code, "MERCHANT_NOT_ALLOWED");
});

test("a refused request is not accepted again in the same run", () => {
  const d = ask("pens", 1, {}, { refused: new Set(["pens#1"]) });
  assert.equal(d.code, "REPEATED_REFUSAL");
});

test("valid_until covers the whole day", () => {
  const p = { valid_until: "2026-12-03" };
  assert.equal(isExpired(p, Date.parse("2026-12-03T23:59:59Z")), false);
  assert.equal(isExpired(p, Date.parse("2026-12-04T00:00:00Z")), true);
});

test("with the gate disabled only the catalog lookup remains", () => {
  const d = decide({ policy: MANDATE, start: start({ paused: true }), run: run(), catalog, productId: "keyboard", quantity: 3, now, gate: false });
  assert.equal(d.decision, "purchased");
  assert.equal(d.code, "GATE_DISABLED");
  assert.equal(d.merchant, "voltix");
});
