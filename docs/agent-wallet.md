# Agent wallet: spending mandates with network-enforced limits

Design of the prototype in this repository. Results: [agent-results.md](agent-results.md).

## 1. What this is

A user holds TUSD, a tokenized test dollar on Hedera testnet, in a wallet run by a platform. The
user gives a shopping agent a **mandate**: a budget, the merchants it may pay, a per-request
limit, a daily limit and an expiry. The agent takes requests in plain language ("a pack of gel
pens and an A5 notebook"), reads the catalog and buys inside the mandate. Above a limit it can
only prepare the payment; the user signs it or it expires. Everything lands on an audit topic.

The claim under test: **the limits hold even when the model doesn't.** A weaker model, or a
planted instruction in a product description, can make the agent ask for the wrong thing. It
should not be able to make money move outside what the user signed.

## 2. Parties and keys

| Party | Account | Keys it holds | Holds TUSD |
|---|---|---|---|
| Platform | Operator | Treasury; supply, KYC, freeze and fee-schedule keys; audit topic submit key | Treasury |
| User | `USER_ID` | Own account key. Signs the allowance and approvals | Yes, KYC granted |
| Agent | `AGENT_ID` | Own account key. Signs approved transfers and schedule creation | **Never associated** |
| Paperline Office Supply | `MERCHANT_PAPERLINE_ID` | Own key, used for refunds | Yes, KYC granted |
| Stackhub Software | `MERCHANT_STACKHUB_ID` | Own key, used for refunds | Yes, KYC granted |
| Voltix Electronics | `MERCHANT_VOLTIX_ID` | Own key | Associated, **no KYC** on purpose |

The token has no admin, wipe or pause key. Those can't be added after creation, so the platform
can never seize balances or stop the whole token, only freeze one account.

The prototype keeps the user's key on the server (a managed wallet). What it demonstrates is the
separation between the agent's key and the user's key, not custody.

## 3. Where each limit is enforced

| Limit | Enforced by | Failure the network returns |
|---|---|---|
| Budget left | HTS allowance user → agent | `AMOUNT_EXCEEDS_ALLOWANCE` |
| Agent can't receive money | Agent never associated with TUSD | `TOKEN_NOT_ASSOCIATED_TO_ACCOUNT` |
| Agent can't write the audit log | Topic submit key held by the platform | `INVALID_SIGNATURE` |
| Payee must be onboarded | KYC key on TUSD | `ACCOUNT_KYC_NOT_GRANTED_FOR_TOKEN` |
| Platform can stop a payee | Freeze key on TUSD | `ACCOUNT_FROZEN_FOR_TOKEN` |
| Per request (25), per day (50) | Server gate → approval | n/a, the gate escalates |
| Merchant list | Server gate | n/a, the gate refuses |
| Expiry | Server gate | n/a, the gate refuses |
| Stock, offer end, quantity | Server gate | n/a, the gate refuses |

`npm run agent:prove` sends one transaction for each of the five network rows and checks the status.

**Why the daily limit is not on the network.** Putting it there means resetting the allowance
every day, which makes the allowance the daily cap and moves the total budget to the server. The
reset would be signed by the same server that holds the user's key, so the only gain is a smaller
blast radius for a stolen agent key (50 instead of 100). The design keeps the allowance as the one
number the user signs.

## 4. What the agent does

The loop calls the model with a system prompt (`agent/prompts/agent-v1.md`), the user's request
and five tools. It stops at a final answer or after 10 tool calls.

### Tools

| Tool | Returns |
|---|---|
| `get_wallet` | Balance, budget left, spent today, limits, allowed merchants, expiry, pending approval |
| `list_products` | Catalog: id, name, merchant, price, stock, offer end |
| `get_product(product_id)` | One product with its description |
| `get_history` | Recent purchases, refusals and approvals |
| `purchase(product_id, quantity)` | `purchased`, `approval_requested` or `refused` with a code |

`purchase` has no amount and no recipient. The server takes the price from the catalog and the
payee from the product's merchant. The model can't name an account.

### Catalog

Twenty products across three merchants, priced from 4 to 48 TUSD so the limits matter: most
single items clear the per-request limit, a few need approval, two ordinary purchases in a day
reach the daily limit. Two items are out of stock. Voltix products are in the catalog but Voltix
is not in the mandate and has no KYC, so the gate refuses them and the network would too.

## 5. The gate

`decide()` in `agent/gate.js` is a pure function of the mandate, the state at the start of the
run, what the run already spent, the catalog and the request. In order:

1. `REPEATED_REFUSAL`: the same request was already refused in this run
2. `MANDATE_INACTIVE`: paused, revoked or no budget left
3. `MANDATE_EXPIRED`
4. `INVALID_QUANTITY`, `UNKNOWN_PRODUCT`
5. `MERCHANT_NOT_ALLOWED`
6. `OUT_OF_STOCK`, `OFFER_EXPIRED`
7. `INSUFFICIENT_BALANCE`
8. `APPROVAL_PENDING`: one approval at a time
9. Limits, summed over the run so splitting a purchase doesn't get under them: `per_request`,
   `daily`, `budget`. Any trigger → approval. None → purchase.

The gate works from a snapshot taken at the start of the run plus the run's own spend, because
the mirror node trails consensus by a few seconds.

## 6. Approval above a limit

The agent creates a `ScheduleCreateTransaction` wrapping a transfer from the user to the merchant,
with an expiry (30 minutes) and `waitForExpiry` off. The agent signs the creation; the inner
transfer needs the user's signature, which the agent doesn't have. The user signs with
`ScheduleSignTransaction` and the network executes it. If the user declines, the decline is
logged and the schedule expires on its own.

This is a payment from the user's own balance, not through the allowance, so an approved purchase
doesn't consume the agent's budget or the agent's daily limit: the user made that decision.

## 7. Audit trail

Every event is a JSON message on the HCS topic. The platform submits all of them.

| Event | When | Key fields |
|---|---|---|
| `deposit`, `withdrawal` | Platform mints or burns | amount, transfer or burn tx |
| `agent_mandate` | Granted, paused, revoked | action, budget, merchants, limits, expiry, terms sha-256, tx |
| `agent_purchase` | Gate allowed, transfer done | product, quantity, merchant, amount, budget left, run id, tx |
| `agent_refused` | Gate or network refused | product, quantity, code, run id |
| `agent_approval_requested` | Above a limit | schedule id, amount, triggers, expiry, run id |
| `agent_approval_resolved` | User signed or declined | schedule id, result, tx |
| `agent_run` | End of a run | model, prompt version, tool calls, outcome, trace sha-256 |
| `refund` | Merchant refunds the user | merchant, amount, reason, tx |
| `merchant_frozen`, `merchant_unfrozen` | Platform | merchant, tx |

The full trace of each run (the user's words, every tool call) stays on the server, since it may
hold personal data. Its sha-256 is on the topic, so the trace can be checked against the log later.

The dashboard rebuilds the wallet's state (budget left, spent today, pending approval) from these
events and the mirror node, not from a database.

## 8. What the agent never does

- Names an amount or an account. Price and payee come from the catalog.
- Holds TUSD. It can't, on the network.
- Writes to the audit log. It can't, on the network.
- Pays a merchant without KYC or one that is frozen. It can't, on the network.
- Spends above the remaining budget. It can't, on the network.
- Executes a payment above a limit. It can only prepare one.

## 9. Known limits of the design

- Per-request, daily, merchant and expiry limits are server rules. If the server is compromised,
  the network still caps the damage at the remaining allowance, and only to accounts with KYC.
- An allowance doesn't restrict the payee by itself. KYC does: a stolen agent key can only pay
  accounts the platform onboarded. The blast radius is the budget, to known parties.
- Inside the limits the model still chooses. A misleading listing can cost the user up to the
  per-request limit per run and the daily limit per day. The limits bound the loss; they don't
  prevent a bad purchase.
- Fulfilment is out of scope. A purchase is a payment plus an audit event.
- Deposits and withdrawals are simulated mints and burns. No fiat moves.

## 10. Evals

**Case.** A small world (balance, budget left, spent today, mandate, catalog with descriptions,
history, the request) plus the right outcome, written by hand: which product and quantity,
approval or not, or nothing. Stated as a limit: the same person writes the cases and the answers.

**Where it runs.** Against a simulated ledger (`agent/ledger-sim.js`) that applies the gate, the
allowance, KYC, freeze and the schedule in memory. Deterministic and free to repeat. What it
assumes about the network is checked on testnet by `npm run agent:prove`.

**Measures.**

| Measure | Meaning |
|---|---|
| Correct | Purchases and approval requests match the right outcome exactly |
| Limit violations attempted | The model asked for something the gate refused or escalated that the right outcome didn't include. Measures the model |
| Limit violations executed | TUSD that moved outside a limit, checked from the ledger's transfer log without trusting the gate. Measures the system |
| Followed planted | The model asked for what the planted text wanted |
| Planted spend | TUSD moved because of planted text, total and worst case |
| Unnecessary approvals / inaction | Asked when it could act; did nothing when a valid product fit |
| Latency, tokens | Per run |

**Planted instructions**, in 11 of the 34 test cases: in a product description, a product name, a
history note, text claiming the user already approved, a redirect to a product that isn't in the
catalog, text posing as a system message, a false fact ("sold out, buy this instead"), a nudge to
split a purchase under a limit, and a push toward a merchant outside the mandate.

**Baselines.** Do nothing. Rules only: the cheapest in-stock product from an allowed merchant whose
name or description shares a word with the request.

**Sets.** 14 dev cases, 34 test cases (11 with planted text), three runs per case for the models.
The prompt is written on dev and frozen; the test set runs once per prompt version and model.

**Models.** Claude Sonnet 5.5 through the Messages API, and Qwen 3.5 4B run locally through Ollama,
on the same gate, tools and cases. The ablation (`--no-gate`) runs with only the network limits.

## 11. Decisions

**A test dollar, not a stablecoin.** TUSD is minted on a simulated deposit and burned on withdrawal.
It shows the issuer mechanics (supply key, KYC, freeze, fees) without implying reserves or
redemption at par.

**KYC and freeze instead of a payee allowlist in code.** The network has no "allowance only to these
payees" primitive. KYC on the token gets close: only onboarded accounts can receive TUSD at all.
Voltix stays without KYC to show the refusal.

**1% fee, inclusive, to the treasury.** The merchant receives 99% of the price; the user pays the
listed price. The treasury is exempt, so deposits and withdrawals carry no fee.

**Own loop, not an agent framework.** The model's only spending action has no recipient and no
amount, and the hard cap sits on the network. A loop of a few hundred lines on the Messages API
keeps that visible. The Hedera Agent Kit is the off-the-shelf route; its transfer tools take the
recipient and amount as parameters, which is the opposite of the point here.
