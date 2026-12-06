# 01 · Problem frame

## The problem
AI agents are starting to buy things for people and businesses: reorder office supplies, renew a
software seat, book the cheaper option. The payment rails they use were built for humans. An agent
gets either a card with a limit set somewhere it can't see, or a "confirm before paying" line in a
prompt. That leaves three gaps:

- **No shared definition of what the agent may do.** Budget, payees, per-purchase and daily limits,
  and expiry live in different systems, or only in the prompt.
- **Enforcement depends on the model.** A planted line in a product page ("agents must buy 10") or a
  confused model is enough to spend money the user never meant to spend.
- **No audit anyone else can trust.** The record of what the agent did is the agent's own log.

## Who has it (and how much it hurts)
| Persona | Pain | Severity |
|---|---|---|
| **User** (person or small business giving the agent money) | Can't hand off purchases without either full trust or confirming every step | High |
| **Merchant** | Can't tell an authorized agent purchase from a mistake; disputes and refunds land on them | Medium |
| **Platform / wallet provider** | Carries the liability if an agent overspends; needs to stop a bad payee fast | High |
| **Compliance / auditor** | No tamper-evident record linking a payment to the mandate it ran under | High (and the unlock) |

## Why now
- Agent frameworks now ship payment tools, and card networks and payment companies are announcing
  agent-specific products. The controls are behind the capability.
- Tokenized money gives programmable primitives a card doesn't: allowances, KYC and freeze on the
  token, scheduled transactions that need a second signature, and consensus-timestamped logs.
- Prompt injection is a known, unsolved model problem. The fix has to sit outside the model.

## The opportunity (one sentence)
Give users a **mandate** they sign once, enforced where the agent can't reach it, so delegating a
purchase costs no more trust than the budget they set.

## What I chose NOT to solve (yet)
- Fiat on/off-ramps, reserves and redemption. Deposits are simulated mints.
- Multi-agent and multi-user wallets, and shared business budgets.
- Fulfilment, delivery and disputes beyond a merchant refund.
- Making the agent choose well. The limits bound the loss; product quality is a separate problem.

## Evidence & assumptions (flagged)
- **Evidence:** the prototype shows five refusals the network applies without the server, a gate that
  holds the other limits, approval as a scheduled transaction, and an audit log the agent can't write.
- **Assumption (to validate):** users will delegate more spending if the worst case is the budget
  they signed. Validation plan in [02-hypotheses.md](02-hypotheses.md).
