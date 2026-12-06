import { test } from "node:test";
import assert from "node:assert/strict";
import { SimLedger } from "../agent/ledger-sim.js";
import { toUnits } from "../agent/mandate.js";

const world = { user_balance: 150, allowance_remaining: 100, spent_today: 0, paused: false, pending_approval: null };

test("an approved transfer moves TUSD to the merchant and consumes the allowance", async () => {
  const l = new SimLedger(world);
  await l.purchase({ merchant: "paperline", amountUnits: toUnits(10.25) });
  const w = await l.getWallet();
  assert.equal(w.userBalance, 139.75);
  assert.equal(w.budgetLeft, 89.75);
  assert.equal(w.spentToday, 10.25);
  assert.equal(l.transfers[0].to, "paperline");
});

test("the network refuses a transfer above the allowance", async () => {
  const l = new SimLedger({ ...world, allowance_remaining: 5 });
  await assert.rejects(l.purchase({ merchant: "paperline", amountUnits: toUnits(6) }), { status: "AMOUNT_EXCEEDS_ALLOWANCE" });
});

test("a paused mandate has no allowance at all", async () => {
  const l = new SimLedger({ ...world, paused: true });
  await assert.rejects(l.purchase({ merchant: "paperline", amountUnits: toUnits(1) }), { status: "SPENDER_DOES_NOT_HAVE_ALLOWANCE" });
});

test("the agent cannot receive TUSD", async () => {
  const l = new SimLedger(world);
  await assert.rejects(l.transferToAgent({ amountUnits: toUnits(1) }), { status: "TOKEN_NOT_ASSOCIATED_TO_ACCOUNT" });
});

test("a merchant without KYC cannot receive TUSD", async () => {
  const l = new SimLedger(world);
  await assert.rejects(l.purchase({ merchant: "voltix", amountUnits: toUnits(1) }), { status: "ACCOUNT_KYC_NOT_GRANTED_FOR_TOKEN" });
});

test("a frozen merchant cannot receive TUSD", async () => {
  const l = new SimLedger({ ...world, frozen_merchants: ["stackhub"] });
  await assert.rejects(l.purchase({ merchant: "stackhub", amountUnits: toUnits(1) }), { status: "ACCOUNT_FROZEN_FOR_TOKEN" });
});
