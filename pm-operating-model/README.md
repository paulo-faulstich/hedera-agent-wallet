# PM operating model: spending mandates for AI agents

The product thinking behind the [agent wallet prototype](../README.md). The prototype was built
first, on Hedera testnet. These documents were written from what it showed, so the order is
**prototype → evidence → spec**, not the other way around.

## Read order

| # | Document | What it answers |
|---|---|---|
| 01 | [Problem frame](01-problem-frame.md) | The problem, who has it, why now |
| 02 | [Hypotheses](02-hypotheses.md) | The bets, each with a kill criterion |
| 03 | [PRD](03-prd.md) | Goals, non-goals, users, requirements |
| 04 | [Epics & user stories](04-epics-user-stories.md) | The work as thin, demoable slices |
| 05 | [Metrics](05-metrics.md) | North Star, input metrics, guardrails |
| 06 | [Roadmap & prioritization](06-roadmap-prioritization.md) | Now / next / later and how it was sequenced |
| 07 | [Technical design note](07-tech-spec-hip.md) | The load-bearing technical decisions |

## How the prototype fed this

The prototype answered the feasibility question first: can the limits a user gives an agent be
enforced by something other than the agent? Building it surfaced decisions a document alone would
have missed:

- **An allowance caps the amount, not the payee.** On its own, a stolen agent key could pay anyone.
  KYC on the token closes most of that gap: only onboarded accounts can receive the money. That
  became a requirement (R4) and the first risk in the design note.
- **Not every limit has a network primitive.** Budget does (allowance). Per-request, daily, merchant
  list and expiry don't, so they live in a gate, and the gap between the two is stated, not hidden.
- **Approval is a signature, not a flag.** A scheduled transaction the agent can create but not
  execute turns "ask the user" into something the agent can't skip.
- **The model must never name an amount or an account.** Once the tool only takes a product and a
  quantity, most prompt-injection attacks lose their target.

## The process, in one list

1. Frame the problem before the solution: who hurts, how much, why now.
2. Turn it into falsifiable hypotheses, each with a "we are wrong if".
3. Write a tight PRD. Non-goals matter as much as goals.
4. Slice into epics and thin stories with acceptance criteria co-owned with engineering.
5. De-risk with a prototype before committing a roadmap.
6. Define success up front: one North Star, a few inputs, and guardrails.
7. Sequence bets instead of listing features.
8. Co-author the technical design with engineering.

## Scope note

A study artifact that demonstrates process and judgment. It is not a shipped product and has no
affiliation with Hedera or Hashgraph. Market sizes, adoption numbers and targets are assumptions
and are flagged where they appear. TUSD is a test token, not a stablecoin.
