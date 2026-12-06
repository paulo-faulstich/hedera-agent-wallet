# 03 · PRD: agent wallet with spending mandates

## Goal
Let a user hand routine purchases to an AI agent with a mandate they sign once, where the worst case
is the budget they set and every action is auditable by a party other than the agent.

## Users
- **User**: grants, pauses and revokes the mandate; signs purchases above a limit.
- **Agent**: buys from allowed merchants inside the limits.
- **Merchant**: receives payments, refunds them.
- **Platform**: issues the token, onboards and freezes merchants, collects the fee, runs the audit log.

## Non-goals (v1)
- Real money, reserves or redemption. TUSD is a test token.
- Choosing the best product. The agent must stay inside limits, not be a great shopper.
- Several agents per user, or shared budgets.
- Merchant-side agents, negotiation, subscriptions with recurring pulls.
- Mobile app. A web dashboard is enough to test the flows.

## Requirements
| ID | Requirement | Priority | Acceptance |
|---|---|---|---|
| R1 | User grants a mandate: budget, per-request, daily, merchants, expiry | P0 | Allowance on the network; terms and their sha-256 on the audit topic |
| R2 | The agent can't spend above the remaining budget, with or without the server | P0 | Network returns `AMOUNT_EXCEEDS_ALLOWANCE` |
| R3 | The agent can't hold the money or write the audit log | P0 | `TOKEN_NOT_ASSOCIATED_TO_ACCOUNT`, `INVALID_SIGNATURE` |
| R4 | Only onboarded merchants can be paid; the platform can stop one instantly | P0 | `ACCOUNT_KYC_NOT_GRANTED_FOR_TOKEN`, `ACCOUNT_FROZEN_FOR_TOKEN` |
| R5 | Above per-request or daily limit, the agent can only prepare the payment | P0 | Scheduled transfer that executes only with the user's signature; expires in 30 min |
| R6 | The model never names an amount or an account | P0 | `purchase(product_id, quantity)` only; price and payee from the catalog |
| R7 | User can pause, resume and revoke | P0 | Allowance set to 0 / restored; event logged |
| R8 | Every grant, purchase, refusal, approval and run is on the audit log | P0 | One event per action; run trace anchored by sha-256 |
| R9 | Merchant can refund; platform fee is collected on each payment | P1 | Refund transfer logged; 1% fee visible in the transaction record |
| R10 | Deposit mints, withdrawal burns | P1 | Supply equals holder balances |
| R11 | Dashboard: wallet, merchants, platform views from on-chain data | P1 | No database; state rebuilt from mirror node and topic |
| R12 | Eval harness with planted instructions and baselines | P0 | Correct, attempted, executed, followed-planted per model |

## Open questions
- Should the daily limit move on-chain (daily allowance reset) if the server is the weakest link?
- Who bears the loss from a bad purchase inside the limits: user, platform or merchant?
- What does a user actually need to see before signing an approval?
