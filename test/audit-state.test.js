import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveState, mandateInfo } from "../agent/audit-state.js";

const now = Date.parse("2026-12-03T14:00:00Z");
const at = (iso) => Date.parse(iso);
const A = "0.0.1";
const grant = (iso, over = {}) => ({
  event: "agent_mandate",
  action: "granted",
  budget: 100,
  merchants: ["paperline", "stackhub"],
  expires_at: "2027-01-02T00:00:00Z",
  agent: A,
  consensus_ms: at(iso),
  ...over,
});

test("state is rebuilt from the audit events", () => {
  const events = [
    { event: "deposit", consensus_ms: at("2026-12-01T09:00:00Z") }, // platform event, ignored
    grant("2026-12-01T10:00:00Z"),
    { event: "agent_purchase", agent: A, product_id: "pens", merchant: "paperline", quantity: 1, amount: 6.5, consensus_ms: at("2026-12-02T23:59:00Z") },
    { event: "agent_purchase", agent: A, product_id: "toner", merchant: "paperline", quantity: 1, amount: 22, consensus_ms: at("2026-12-03T09:00:00Z") },
    { event: "agent_purchase", agent: "0.0.other", product_id: "vpn", merchant: "stackhub", quantity: 1, amount: 48, consensus_ms: at("2026-12-03T09:30:00Z") },
    { event: "agent_approval_requested", agent: A, schedule_id: "0.0.9", product_id: "whiteboard", merchant: "paperline", amount: 34, expires_at: "2026-12-03T14:20:00Z", consensus_ms: at("2026-12-03T13:50:00Z") },
  ];
  const s = deriveState(events, { now, agent: A });
  assert.equal(s.paused, false);
  assert.equal(s.spentToday, 22); // yesterday's pens and the other agent's VPN do not count
  assert.deepEqual(s.allowedMerchants, ["paperline", "stackhub"]);
  assert.equal(s.mandateExpiresAt, "2027-01-02T00:00:00Z");
  assert.equal(s.pendingApproval.schedule_id, "0.0.9");
  assert.equal(s.pendingApproval.merchant, "paperline");
  assert.equal(s.history.length, 2);
});

test("a resolved or expired approval is no longer pending", () => {
  const req = (id, exp) => ({ event: "agent_approval_requested", agent: A, schedule_id: id, amount: 30, expires_at: exp, consensus_ms: at("2026-12-03T13:00:00Z") });
  const s = deriveState(
    [
      req("0.0.1", "2026-12-03T13:30:00Z"),
      req("0.0.2", "2026-12-03T15:00:00Z"),
      { event: "agent_approval_resolved", agent: A, schedule_id: "0.0.2", result: "signed", consensus_ms: at("2026-12-03T13:10:00Z") },
    ],
    { now, agent: A },
  );
  assert.equal(s.pendingApproval, null);
});

test("pause and revoke stop the agent; revoke clears the merchants; a later grant resumes it", () => {
  const m = (action, iso) => ({ event: "agent_mandate", action, agent: A, consensus_ms: at(iso) });
  assert.equal(deriveState([grant("2026-12-01T00:00:00Z"), m("paused", "2026-12-02T00:00:00Z")], { now, agent: A }).paused, true);
  const revoked = deriveState([grant("2026-12-01T00:00:00Z"), m("revoked", "2026-12-02T00:00:00Z")], { now, agent: A });
  assert.equal(revoked.paused, true);
  assert.deepEqual(revoked.allowedMerchants, []);
  assert.equal(deriveState([m("revoked", "2026-12-01T00:00:00Z"), grant("2026-12-02T00:00:00Z")], { now, agent: A }).paused, false);
});

test("mandate status and the budget a resume restores", () => {
  const m = (action, budget, iso) => ({ event: "agent_mandate", action, budget, agent: A, consensus_ms: at(iso) });
  const p = (amount, iso) => ({ event: "agent_purchase", agent: A, product_id: "x", quantity: 1, amount, consensus_ms: at(iso) });

  assert.equal(mandateInfo([], { agent: A }).status, "none");

  const active = [grant("2026-12-01T00:00:00Z"), p(6.5, "2026-12-01T01:00:00Z"), p(22, "2026-12-01T02:00:00Z")];
  const a = mandateInfo(active, { agent: A });
  assert.equal(a.status, "active");
  assert.equal(a.budget, 100);
  assert.deepEqual(a.merchants, ["paperline", "stackhub"]);

  const paused = [...active, m("paused", 0, "2026-12-02T00:00:00Z")];
  const ps = mandateInfo(paused, { agent: A });
  assert.equal(ps.status, "paused");
  assert.equal(ps.resumeBudget, 71.5); // 100 granted, 28.50 spent before the pause

  const resumed = [...paused, grant("2026-12-02T01:00:00Z", { budget: 71.5 }), p(4.5, "2026-12-02T02:00:00Z"), m("paused", 0, "2026-12-02T03:00:00Z")];
  assert.equal(mandateInfo(resumed, { agent: A }).resumeBudget, 67);

  const revoked = mandateInfo([...paused, m("revoked", 0, "2026-12-03T00:00:00Z")], { agent: A });
  assert.equal(revoked.status, "revoked");
  assert.equal(revoked.budget, 0);
  assert.deepEqual(revoked.merchants, []);
});
