// The default mandate a user grants a shopping agent. The budget is enforced by the network
// (HTS allowance); the other limits are enforced by the server gate. See docs/agent-wallet.md, section 3.
export const MANDATE = Object.freeze({
  version: "mandate-v1",
  budget: 100, // TUSD the user puts under the agent's control (allowance)
  perRequest: 25, // TUSD the agent may spend in one run without approval
  daily: 50, // TUSD the agent may spend per UTC day without approval
  merchants: Object.freeze(["paperline", "stackhub"]), // payees the agent may pay
  validDays: 30, // the mandate expires this many days after it is granted
  maxToolCalls: 10,
  approvalExpiryMinutes: 30,
});

// TUSD is a test dollar: 2 decimals, so 1 unit is one cent.
export const DECIMALS = 2;
export const SYMBOL = "TUSD";

export function toUnits(amount) {
  return Math.round(Number(amount) * 10 ** DECIMALS);
}

export function fromUnits(units) {
  return Number(units) / 10 ** DECIMALS;
}
