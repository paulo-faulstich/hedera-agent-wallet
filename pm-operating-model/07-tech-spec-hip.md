# 07 · Technical design note

Three decisions carry the design. Full detail in [agent-wallet.md](../docs/agent-wallet.md).

## 1. The budget is an HTS allowance, not a number in a database
- **Decision:** `AccountAllowanceApproveTransaction` from user to agent, signed by the user. The agent
  pays with `addApprovedTokenTransfer`. Pause and revoke set it to 0.
- **Why:** the network refuses anything above it, so the worst case doesn't depend on the server.
- **Trade-off:** an allowance caps the amount, not the payee. Mitigated with KYC on the token (only
  onboarded accounts can receive). Per-request, daily, merchant list and expiry stay in the gate.

## 2. Approval is a scheduled transaction
- **Decision:** above a limit, the agent creates a `ScheduleCreateTransaction` wrapping a transfer
  user → merchant, expiring in 30 minutes. The user signs with `ScheduleSignTransaction`.
- **Why:** "ask the user" becomes a missing signature the agent can't supply, not an instruction it
  could skip.
- **Detail:** the executed transfer shares the schedule's transaction id with a `scheduled` flag;
  the mirror node query needs `?scheduled=true` to find it.

## 3. The model never names an amount or an account
- **Decision:** the only spending tool is `purchase(product_id, quantity)`. Price and payee come from
  the catalog; a pure `decide()` checks the mandate before any signature.
- **Why:** removes the target of most injection attacks. A planted instruction can still pick the
  wrong product, but not a new recipient or a bigger amount.
- **Detail:** limits are summed over the run, so splitting a purchase into smaller calls doesn't
  get under them.

## Other implementation notes
- **Fees:** a 1% inclusive fractional fee to the treasury. A receipt doesn't show it; the
  transaction record's `assessed_custom_fees` does.
- **Agent can't hold TUSD:** its account is never associated with the token.
- **Audit:** HCS topic with a platform-held submit key. Run traces stay on the server; their sha-256
  goes on the topic.
- **Reads:** dashboard reads the public mirror node directly; writes go through a local server
  holding the keys. The mirror node trails consensus by seconds, so the gate works from a snapshot
  taken at the start of the run.
