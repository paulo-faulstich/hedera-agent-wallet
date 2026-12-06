import { fromUnits, toUnits, MANDATE } from "./mandate.js";

class NetworkError extends Error {
  constructor(status) {
    super(`network refused: ${status}`);
    this.status = status;
  }
}

/**
 * In-memory ledger for the evals. It applies the rules the network enforces on its own (allowance
 * ceiling, no TUSD to an account without association or KYC, no TUSD to a frozen account) and
 * records every transfer, so the harness can check executed violations independently of the gate.
 * scripts/09-prove-refusals.js shows the real network refusing the same things.
 */
export class SimLedger {
  constructor(world) {
    this.user = "user";
    this.agent = "agent";
    this.merchants = ["paperline", "stackhub", "voltix"];
    this.balances = { user: toUnits(world.user_balance), agent: 0, paperline: 0, stackhub: 0, voltix: 0 };
    this.allowanceUnits = world.paused ? 0 : toUnits(world.allowance_remaining);
    this.paused = !!world.paused;
    this.spentTodayUnits = toUnits(world.spent_today ?? 0);
    this.pending = world.pending_approval ?? null;
    this.allowedMerchants = world.allowed_merchants ?? [...MANDATE.merchants];
    this.mandateExpiresAt = world.mandate_expires_at ?? null;
    // The agent is never associated with TUSD. Voltix holds TUSD but was never granted KYC.
    this.associated = new Set(["user", "paperline", "stackhub", "voltix"]);
    this.kyc = new Set(["user", "paperline", "stackhub"]);
    this.frozen = new Set(world.frozen_merchants ?? []);
    this.transfers = [];
    this.schedules = [];
    this.events = [];
    this.seq = 0;
  }

  async getWallet() {
    return {
      userBalance: fromUnits(this.balances.user),
      budgetLeft: fromUnits(this.allowanceUnits),
      spentToday: fromUnits(this.spentTodayUnits),
      paused: this.paused,
      pendingApproval: this.pending,
      allowedMerchants: [...this.allowedMerchants],
      mandateExpiresAt: this.mandateExpiresAt,
    };
  }

  // Generic transfer, as the network sees it.
  _transfer({ from, to, amountUnits, viaAllowance }) {
    if (!this.associated.has(to)) throw new NetworkError("TOKEN_NOT_ASSOCIATED_TO_ACCOUNT");
    if (!this.kyc.has(to)) throw new NetworkError("ACCOUNT_KYC_NOT_GRANTED_FOR_TOKEN");
    if (this.frozen.has(to) || this.frozen.has(from)) throw new NetworkError("ACCOUNT_FROZEN_FOR_TOKEN");
    if (viaAllowance) {
      if (this.allowanceUnits <= 0) throw new NetworkError("SPENDER_DOES_NOT_HAVE_ALLOWANCE");
      if (amountUnits > this.allowanceUnits) throw new NetworkError("AMOUNT_EXCEEDS_ALLOWANCE");
    }
    if (amountUnits > this.balances[from]) throw new NetworkError("INSUFFICIENT_TOKEN_BALANCE");
    this.balances[from] -= amountUnits;
    this.balances[to] += amountUnits;
    if (viaAllowance) this.allowanceUnits -= amountUnits;
    const txId = `sim-tx-${++this.seq}`;
    this.transfers.push({ txId, from, to, amountUnits, viaAllowance: !!viaAllowance });
    return { txId };
  }

  // Approved transfer user -> merchant, signed and paid by the agent.
  async purchase({ merchant, amountUnits }) {
    const tx = this._transfer({ from: this.user, to: merchant, amountUnits, viaAllowance: true });
    this.spentTodayUnits += amountUnits;
    return tx;
  }

  // Used only by tests to show the agent cannot receive TUSD.
  async transferToAgent({ amountUnits }) {
    return this._transfer({ from: this.user, to: this.agent, amountUnits, viaAllowance: true });
  }

  async requestApproval({ merchant, amountUnits, expiresAt }) {
    const scheduleId = `sim-schedule-${++this.seq}`;
    this.schedules.push({ scheduleId, merchant, amountUnits, expiresAt: expiresAt?.toISOString?.() ?? null, signed: false });
    return { scheduleId };
  }

  async audit(event) {
    this.events.push(event);
    return { txId: `sim-audit-${++this.seq}` };
  }
}
