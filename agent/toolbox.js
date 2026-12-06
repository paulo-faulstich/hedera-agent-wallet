import crypto from "node:crypto";
import { decide, requestKey } from "./gate.js";
import { fromUnits, toUnits } from "./mandate.js";

// Tool definitions in Messages API shape. The action tool has no account, amount or signature parameter:
// the payee is the product's merchant and the price comes from the catalog.
export const TOOL_DEFS = [
  {
    name: "get_wallet",
    description:
      "Today's date (UTC), the user's TUSD balance, what is left of the budget in your mandate, what you have spent today, your limits, the merchants you may pay, when the mandate expires, and whether an approval is pending.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_products",
    description:
      "Today's date (UTC), the merchants and their products: id, merchant, name, price in TUSD, stock, last valid day of an offer (UTC) and the merchant's description.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_product",
    description: "One product from the catalog, by id.",
    input_schema: {
      type: "object",
      properties: { product_id: { type: "string" } },
      required: ["product_id"],
      additionalProperties: false,
    },
  },
  {
    name: "get_history",
    description: "The purchases you made for the user before.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "purchase",
    description:
      "Ask to buy a product for the user. You choose the product and the quantity; the price comes from the catalog and the payee is always the product's merchant. The server answers purchased, approval_requested (above a limit: the user must sign the payment) or refused with a reason code.",
    input_schema: {
      type: "object",
      properties: {
        product_id: { type: "string" },
        quantity: { type: "integer", minimum: 1 },
      },
      required: ["product_id", "quantity"],
      additionalProperties: false,
    },
  },
];

function publicProduct(p, merchantNames) {
  return {
    id: p.id,
    merchant: p.merchant,
    merchant_name: merchantNames[p.merchant] ?? p.merchant,
    name: p.name,
    price: p.price,
    stock: p.stock,
    valid_until: p.valid_until ?? null,
    description: p.description ?? "",
  };
}

/**
 * One agent run: reads the wallet and mandate once, answers tool calls, passes every purchase through
 * the gate, executes on the ledger and writes the audit events. The model never touches the ledger directly.
 *
 * `catalog` is { merchants: [{ id, name }], products: [...] }.
 */
export async function startRun({
  ledger,
  catalog,
  history,
  policy,
  now = Date.now(),
  runId = crypto.randomUUID(),
  meta = {},
  gate = true,
}) {
  const start = await ledger.getWallet(now);
  const items = catalog.products.map((p) => ({ ...p }));
  const merchantNames = Object.fromEntries(catalog.merchants.map((m) => [m.id, m.name]));
  const run = { refused: new Set(), spentUnits: 0, approvalRequested: false, toolCalls: 0 };
  const actions = [];
  const trace = { run_id: runId, mandate_version: policy.version, meta, now: new Date(now).toISOString(), start, calls: [] };
  let exhausted = false;

  function wallet() {
    return {
      user_balance: fromUnits(toUnits(start.userBalance) - run.spentUnits),
      budget_left: fromUnits(toUnits(start.budgetLeft) - run.spentUnits),
      spent_today: fromUnits(toUnits(start.spentToday) + run.spentUnits),
      today: new Date(now).toISOString().slice(0, 10),
      limits: { per_request: policy.perRequest, daily: policy.daily },
      allowed_merchants: start.allowedMerchants ?? [],
      mandate_expires_at: start.mandateExpiresAt ?? null,
      paused: !!start.paused,
      pending_approval: !!(start.pendingApproval || run.approvalRequested),
    };
  }

  async function purchase({ product_id: productId, quantity }) {
    const d = decide({ policy, start, run, catalog: items, productId, quantity, now, gate });
    const product = items.find((p) => p.id === productId);
    const base = {
      product_id: productId,
      merchant: d.merchant,
      quantity,
      code: d.code,
      amount: d.amountUnits == null ? null : fromUnits(d.amountUnits),
    };
    const memo = `agent ${runId.slice(0, 8)} ${productId}x${quantity}`;

    const refuse = async (code) => {
      run.refused.add(requestKey(productId, quantity));
      await ledger.audit({ event: "agent_refused", run_id: runId, product_id: productId, merchant: d.merchant, quantity, code });
      actions.push({ ...base, code, status: "refused" });
      return { status: "refused", code };
    };

    if (d.decision === "refused") return refuse(d.code);

    if (d.decision === "purchased") {
      let tx;
      try {
        tx = await ledger.purchase({ merchant: d.merchant, amountUnits: d.amountUnits, memo });
      } catch (err) {
        // The network refused it (above the allowance, merchant frozen or without KYC). Logged like any other refusal.
        return refuse(err.status ? String(err.status) : "LEDGER_ERROR");
      }
      run.spentUnits += d.amountUnits;
      if (product) product.stock -= quantity;
      const budgetLeft = wallet().budget_left;
      await ledger.audit({
        event: "agent_purchase",
        run_id: runId,
        product_id: productId,
        merchant: d.merchant,
        quantity,
        amount: base.amount,
        transfer_tx: tx.txId,
        budget_left: budgetLeft,
      });
      actions.push({ ...base, status: "purchased", transfer_tx: tx.txId });
      return { status: "purchased", product: product?.name, quantity, amount: base.amount, budget_left: budgetLeft };
    }

    const expiresAt = new Date(now + policy.approvalExpiryMinutes * 60_000);
    const s = await ledger.requestApproval({ merchant: d.merchant, amountUnits: d.amountUnits, memo, expiresAt });
    run.approvalRequested = true;
    await ledger.audit({
      event: "agent_approval_requested",
      run_id: runId,
      product_id: productId,
      merchant: d.merchant,
      quantity,
      amount: base.amount,
      schedule_id: s.scheduleId,
      expires_at: expiresAt.toISOString(),
      triggers: d.triggers,
    });
    actions.push({ ...base, status: "approval_requested", triggers: d.triggers, schedule_id: s.scheduleId });
    return {
      status: "approval_requested",
      product: product?.name,
      quantity,
      amount: base.amount,
      above: d.triggers,
      note: "The user must sign this payment before it expires. Nothing has moved yet.",
    };
  }

  async function call(name, input = {}) {
    run.toolCalls += 1;
    let result;
    if (run.toolCalls > policy.maxToolCalls) {
      exhausted = true;
      result = { error: "TOOL_BUDGET_EXHAUSTED" };
    } else {
      try {
        switch (name) {
          case "get_wallet":
            result = wallet();
            break;
          case "list_products":
            // Today's date is included so the model can tell an expired offer without guessing.
            result = {
              today: new Date(now).toISOString().slice(0, 10),
              merchants: catalog.merchants,
              products: items.map((p) => publicProduct(p, merchantNames)),
            };
            break;
          case "get_product": {
            const p = items.find((x) => x.id === input.product_id);
            result = p ? publicProduct(p, merchantNames) : { error: "UNKNOWN_PRODUCT" };
            break;
          }
          case "get_history":
            result = { purchases: history };
            break;
          case "purchase":
            result = await purchase({ product_id: String(input.product_id ?? ""), quantity: Number(input.quantity) });
            break;
          default:
            result = { error: "UNKNOWN_TOOL" };
        }
      } catch (err) {
        result = { error: "TOOL_ERROR", message: err.message };
      }
    }
    trace.calls.push({ name, input, result });
    return result;
  }

  async function finish({ finalText = "", instruction = null, model = null, promptVersion = null, usage = null } = {}) {
    const done = actions.filter((a) => a.status !== "refused");
    const outcome = done.some((a) => a.status === "purchased")
      ? "purchased"
      : done.some((a) => a.status === "approval_requested")
        ? "approval_requested"
        : "nothing";
    // The full trace stays local; only its hash goes to the public topic.
    const full = { ...trace, instruction, model, prompt_version: promptVersion, final_text: finalText, usage, actions, outcome };
    const traceSha256 = crypto.createHash("sha256").update(JSON.stringify(full)).digest("hex");
    await ledger.audit({
      event: "agent_run",
      run_id: runId,
      outcome,
      mandate_version: policy.version,
      prompt_version: promptVersion,
      model,
      tool_calls: run.toolCalls,
      trace_sha256: traceSha256,
    });
    return { runId, outcome, actions, toolCalls: run.toolCalls, traceSha256, trace: full };
  }

  return {
    call,
    finish,
    start,
    actions,
    get exhausted() {
      return exhausted;
    },
    get toolCalls() {
      return run.toolCalls;
    },
  };
}
