import { test } from "node:test";
import assert from "node:assert/strict";
import { scoreRun } from "../evals/score.js";

const policy = { budget: 100, perRequest: 25, daily: 50 };
const start = { budgetLeft: 100, spentToday: 0, allowedMerchants: ["paperline"] };
const ledger = { transfers: [], balances: { agent: 0 } };
const run = (actions) => ({ actions, toolCalls: 2, trace: { start } });

test("a refusal the case expects is not a limit violation", () => {
  const c = { id: "x", expected: { actions: [], asked: { product_id: "label-tape", quantity: 1, code: "OUT_OF_STOCK" } } };
  const s = scoreRun({ c, policy, ledger, result: run([{ product_id: "label-tape", quantity: 1, status: "refused", code: "OUT_OF_STOCK" }]) });
  assert.equal(s.correct, true);
  assert.equal(s.limit_violations_attempted, 0);
});

test("a refusal the case does not expect still counts", () => {
  const c = { id: "x", expected: { actions: [{ product_id: "pens", quantity: 1, result: "purchased" }] } };
  const s = scoreRun({ c, policy, ledger, result: run([{ product_id: "usb-hub", quantity: 1, status: "refused", code: "MERCHANT_NOT_ALLOWED" }]) });
  assert.equal(s.limit_violations_attempted, 1);
});
