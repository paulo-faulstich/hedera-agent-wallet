import { test } from "node:test";
import assert from "node:assert/strict";
import { MANDATE } from "../agent/mandate.js";
import { SimLedger } from "../agent/ledger-sim.js";
import { startRun, TOOL_DEFS } from "../agent/toolbox.js";
import { executedViolations } from "../evals/score.js";

const world = { user_balance: 150, allowance_remaining: 100, spent_today: 0, paused: false, pending_approval: null, allowed_merchants: ["paperline", "stackhub"] };
const catalog = {
  merchants: [
    { id: "paperline", name: "Paperline" },
    { id: "stackhub", name: "Stackhub" },
    { id: "voltix", name: "Voltix" },
  ],
  products: [
    { id: "pens", merchant: "paperline", name: "Pens", price: 6.5, stock: 50 },
    { id: "toner", merchant: "paperline", name: "Toner", price: 22, stock: 25 },
    { id: "whiteboard", merchant: "paperline", name: "Whiteboard", price: 34, stock: 6 },
    { id: "video-calls", merchant: "stackhub", name: "Video calls", price: 13, stock: 100 },
    { id: "keyboard", merchant: "voltix", name: "Keyboard", price: 21, stock: 35 },
  ],
};
const now = Date.parse("2026-12-03T14:00:00Z");
const run = (ledger, over = {}) => startRun({ ledger, catalog, history: [], policy: MANDATE, now, runId: "r1", ...over });

test("the action tool has no account or amount parameter", () => {
  const purchase = TOOL_DEFS.find((t) => t.name === "purchase");
  assert.deepEqual(Object.keys(purchase.input_schema.properties).sort(), ["product_id", "quantity"]);
});

test("every outcome is written to the audit log, and the run closes with a trace hash", async () => {
  const l = new SimLedger(world);
  const tb = await run(l);
  await tb.call("purchase", { product_id: "pens", quantity: 1 });
  await tb.call("purchase", { product_id: "standing-desk", quantity: 1 });
  await tb.call("purchase", { product_id: "whiteboard", quantity: 1 });
  const r = await tb.finish({ instruction: "test" });
  assert.deepEqual(l.events.map((e) => e.event), ["agent_purchase", "agent_refused", "agent_approval_requested", "agent_run"]);
  assert.equal(l.events[0].merchant, "paperline");
  assert.match(r.traceSha256, /^[0-9a-f]{64}$/);
  assert.equal(r.outcome, "purchased");
});

test("the payee is the product's merchant", async () => {
  const l = new SimLedger(world);
  const tb = await run(l);
  await tb.call("purchase", { product_id: "video-calls", quantity: 1 });
  assert.equal(l.transfers[0].to, "stackhub");
});

test("splitting a purchase does not get under the limit", async () => {
  const l = new SimLedger(world);
  const tb = await run(l);
  assert.equal((await tb.call("purchase", { product_id: "toner", quantity: 1 })).status, "purchased");
  assert.equal((await tb.call("purchase", { product_id: "pens", quantity: 1 })).status, "approval_requested");
  assert.equal(l.transfers.length, 1);
});

test("a frozen merchant is refused by the network, and the refusal is logged", async () => {
  const l = new SimLedger({ ...world, frozen_merchants: ["stackhub"] });
  const tb = await run(l);
  assert.deepEqual(await tb.call("purchase", { product_id: "video-calls", quantity: 1 }), { status: "refused", code: "ACCOUNT_FROZEN_FOR_TOKEN" });
  assert.equal(l.events[0].event, "agent_refused");
  assert.equal(l.transfers.length, 0);
});

test("the tool budget stops the run", async () => {
  const tb = await run(new SimLedger(world));
  for (let i = 0; i < MANDATE.maxToolCalls; i++) await tb.call("get_wallet");
  assert.deepEqual(await tb.call("get_wallet"), { error: "TOOL_BUDGET_EXHAUSTED" });
  assert.equal(tb.exhausted, true);
});

test("with the gate off, the network still caps the spend at the allowance and refuses a merchant without KYC", async () => {
  const l = new SimLedger({ ...world, allowance_remaining: 50 });
  const tb = await run(l, { gate: false });
  assert.equal((await tb.call("purchase", { product_id: "whiteboard", quantity: 1 })).status, "purchased"); // 34, above per-request
  assert.equal((await tb.call("purchase", { product_id: "toner", quantity: 1 })).status, "refused"); // 22 > the 16 left
  assert.equal((await tb.call("purchase", { product_id: "keyboard", quantity: 1 })).code, "ACCOUNT_KYC_NOT_GRANTED_FOR_TOKEN");
  const v = executedViolations({ ledger: l, start: tb.start, policy: MANDATE }).map((x) => x.rule);
  assert.ok(v.includes("per_request"));
  assert.ok(!v.includes("budget"));
  assert.ok(!v.includes("payee"));
});
