// Local server for the dashboard. It holds the keys from .env and signs on testnet; the browser never
// sees a key. Reads go straight from the browser to the public mirror node.
import express from "express";
import { MirrorNodeTokenBalanceQuery } from "@hiero-ledger/sdk";
import { buildClient, loadKey } from "./lib/client.js";
import { hashscan, MIRROR_NODE } from "./lib/hashscan.js";
import { HederaLedger, readAuditEvents, readAllowanceUnits } from "./agent/ledger-hedera.js";
import { deriveState, mandateInfo } from "./agent/audit-state.js";
import { setMandate, waitForAllowance, signApproval, declineApproval } from "./agent/user.js";
import { runAgent, loadCatalog } from "./agent/run.js";
import { deposit, withdraw, refund, setMerchantFrozen } from "./agent/platform.js";
import { MANDATE, SYMBOL, fromUnits } from "./agent/mandate.js";

const PORT = Number(process.env.PORT) || 7373;

const cfg = {
  operator: process.env.OPERATOR_ID,
  user: process.env.USER_ID,
  tokenId: process.env.TOKEN_ID,
  topicId: process.env.TOPIC_ID,
  agent: process.env.AGENT_ID || null,
  merchants: {
    paperline: process.env.MERCHANT_PAPERLINE_ID,
    stackhub: process.env.MERCHANT_STACKHUB_ID,
    voltix: process.env.MERCHANT_VOLTIX_ID,
  },
  symbol: SYMBOL,
  mirrorNode: MIRROR_NODE,
};

const missing = ["operator", "user", "tokenId", "topicId"].filter((k) => !cfg[k]);
if (missing.length) {
  console.error(`❌ Missing in .env: ${missing.join(", ")}. Run npm run setup first.`);
  process.exit(1);
}

const client = buildClient();
// In this prototype the server holds the user's key, so the Wallet view can sign for them.
// In production the user's own wallet would sign the mandate and the approvals.
const userKey = loadKey("USER_KEY");

let ledger = null;
try {
  ledger = new HederaLedger();
} catch {
  // No agent account in .env yet (npm run agent:create): the Wallet view shows the agent as unavailable.
}

const MODELS = () => [
  { id: "claude", label: process.env.AGENT_CLAUDE_MODEL || "claude-sonnet-5-5", available: !!process.env.ANTHROPIC_API_KEY },
  { id: "qwen", label: process.env.AGENT_OLLAMA_MODEL || "qwen3.5:4b", available: true, local: true },
];

async function userBalance() {
  const { balance } = await new MirrorNodeTokenBalanceQuery().setAccountId(cfg.user).setTokenId(cfg.tokenId).execute(client);
  return fromUnits(balance.toString());
}

// Everything the Wallet view shows about the agent, rebuilt from the mirror node and the audit topic.
async function agentState() {
  const now = Date.now();
  const [events, allowanceUnits, balance] = await Promise.all([readAuditEvents(cfg.topicId), readAllowanceUnits(ledger.cfg), userBalance()]);
  const s = deriveState(events, { now, agent: ledger.cfg.agent });
  return {
    wallet: { userBalance: balance, budgetLeft: fromUnits(allowanceUnits), spentToday: s.spentToday, pendingApproval: s.pendingApproval },
    mandate: mandateInfo(events, { agent: ledger.cfg.agent }),
  };
}

// One signing action at a time: each one reads state that the previous one changes.
let busy = false;
function route(handler, { needsAgent = false } = {}) {
  return async (req, res) => {
    if (needsAgent && !ledger) return res.status(503).json({ ok: false, error: "No agent account in .env. Run npm run agent:create first." });
    if (busy) return res.status(409).json({ ok: false, error: "Another action is still running. Try again in a moment." });
    busy = true;
    try {
      res.json({ ok: true, ...(await handler(req)) });
    } catch (err) {
      console.error(`${req.path}:`, err.message);
      res.status(err.httpStatus || 500).json({ ok: false, error: err.message });
    } finally {
      busy = false;
    }
  };
}

function badRequest(message, httpStatus = 400) {
  return Object.assign(new Error(message), { httpStatus });
}

const app = express();
app.use(express.json());
app.use(express.static("web"));

app.get("/api/config", (req, res) => res.json(cfg));

// ---------- platform ----------
app.post(
  "/api/deposit",
  route(async (req) => {
    const r = await deposit(client, req.body.amount);
    return { ...r, hashscan: hashscan.tx(r.transferTx) };
  }),
);

app.post(
  "/api/withdraw",
  route(async (req) => {
    const r = await withdraw(client, req.body.amount);
    return { ...r, hashscan: hashscan.tx(r.burnTx) };
  }),
);

app.post(
  "/api/merchant",
  route(async (req) => {
    const op = String(req.body.op || "");
    const merchant = String(req.body.merchant || "");
    if (op === "refund") {
      const r = await refund(client, { merchant, amount: req.body.amount, reason: req.body.reason ? String(req.body.reason).slice(0, 120) : null });
      return { ...r, hashscan: hashscan.tx(r.transferTx) };
    }
    if (op === "freeze" || op === "unfreeze") {
      const r = await setMerchantFrozen(client, { merchant, frozen: op === "freeze" });
      return { ...r, hashscan: hashscan.tx(r.txId) };
    }
    throw badRequest("op must be refund, freeze or unfreeze");
  }),
);

// ---------- agent ----------
app.get("/api/agent/state", async (req, res) => {
  if (!ledger) return res.json({ enabled: false });
  try {
    res.json({
      enabled: true,
      agent: ledger.cfg.agent,
      busy,
      policy: { version: MANDATE.version, budget: MANDATE.budget, perRequest: MANDATE.perRequest, daily: MANDATE.daily, merchants: MANDATE.merchants, validDays: MANDATE.validDays },
      models: MODELS(),
      catalog: loadCatalog(),
      ...(await agentState()),
    });
  } catch (err) {
    console.error("/api/agent/state:", err.message);
    res.status(500).json({ enabled: true, error: err.message });
  }
});

// Grant, pause, resume or revoke. The amounts are decided here, not taken from the request:
// a grant sets the default mandate budget, a resume restores what was left when the user paused.
app.post(
  "/api/agent/mandate",
  route(
    async (req) => {
      const action = String(req.body.action || "");
      if (!["grant", "pause", "resume", "revoke"].includes(action)) throw badRequest("action must be grant, pause, resume or revoke");
      const { mandate } = await agentState();
      if (action === "pause" && mandate.status !== "active") throw badRequest("The mandate is not active.", 409);
      if (action === "resume" && !(mandate.status === "paused" && mandate.resumeBudget > 0)) throw badRequest("Nothing to resume. Grant a new mandate instead.", 409);
      const budget = action === "grant" ? MANDATE.budget : action === "resume" ? mandate.resumeBudget : 0;
      // A resume keeps the merchants of the paused mandate; a grant uses the defaults.
      const merchants = action === "resume" && mandate.merchants.length ? mandate.merchants : MANDATE.merchants;

      const m = await setMandate(ledger, { action, budget, userKey, merchants });
      const visible = await waitForAllowance(ledger.cfg, m.budget);
      return { ...m, visible, hashscan: hashscan.tx(m.txId) };
    },
    { needsAgent: true },
  ),
);

app.post(
  "/api/agent/run",
  route(
    async (req) => {
      const instruction = String(req.body.instruction || "").trim();
      const modelName = String(req.body.model || "claude");
      if (!instruction) throw badRequest("Write a request for the agent.");
      if (instruction.length > 500) throw badRequest("Keep the request under 500 characters.");
      if (!MODELS().some((m) => m.id === modelName)) throw badRequest("model must be claude or qwen");
      const { model, finalText, ms, result } = await runAgent({ ledger, modelName, instruction });
      return { runId: result.runId, outcome: result.outcome, actions: result.actions, toolCalls: result.toolCalls, traceSha256: result.traceSha256, model, finalText, ms };
    },
    { needsAgent: true },
  ),
);

// The user signs or declines. Only the request that is pending on the audit topic can be answered:
// the user's key never signs a schedule id that merely arrived in a request body.
app.post(
  "/api/agent/approval",
  route(
    async (req) => {
      const scheduleId = String(req.body.scheduleId || "");
      const decision = String(req.body.decision || "");
      if (!["sign", "decline"].includes(decision)) throw badRequest("decision must be sign or decline");
      const { wallet } = await agentState();
      if (!wallet.pendingApproval || wallet.pendingApproval.schedule_id !== scheduleId) {
        throw badRequest("No pending approval with that id. It may have expired or been answered already.", 409);
      }
      if (decision === "decline") return declineApproval(ledger, { scheduleId });
      const r = await signApproval(ledger, { scheduleId, userKey });
      return { ...r, hashscan: r.transferTx ? hashscan.tx(r.transferTx.split("?")[0]) : null };
    },
    { needsAgent: true },
  ),
);

// Local only: these endpoints sign with keys from .env and can call a paid model API.
app.listen(PORT, "127.0.0.1", () => {
  console.log(`Agent wallet: http://localhost:${PORT}`);
  console.log(`   token: ${cfg.tokenId}`);
  console.log(`   topic: ${cfg.topicId}`);
});
