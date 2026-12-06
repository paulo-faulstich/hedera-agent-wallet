# Hedera Agent Wallet

**An AI shopping agent that pays merchants inside a mandate the user signed, with the limits enforced
by the network, approval above them, and an audit log the agent cannot write to.**

Built on Hedera **testnet** with the Hiero JavaScript SDK. TUSD, the token used here, is a test
token with no value. This is a prototype, not a payments product.

Walkthrough in two parts ([video, 2.5 min](docs/media/walkthrough.mp4)). Part 1 is the money: the
token's keys, a deposit and a merchant refund, all on testnet. Part 2 is the agent with Claude: a
purchase refused by the network while the merchant is frozen, one inside the limits, one above the
per-request limit that waits for the user's signature, and one from a merchant outside the mandate.

https://github.com/user-attachments/assets/54ef8259-d478-467d-b3ec-c0aaa5264e35

## The problem

Agents that buy things for people are arriving faster than the controls around them. Today an
agent usually gets one of two things: a card number with a spending limit set somewhere the agent
can't see, or a "please confirm" step in a prompt. Neither gives the user, the merchant or an
auditor a clear answer to three questions:

1. **What exactly was the agent allowed to do?** Budget, payees, per-request and daily limits, expiry.
2. **Who stops it when it goes outside that?** If the answer is "the model follows the prompt", a
   planted instruction in a product description is enough to spend the user's money.
3. **What did it actually do, and can anyone check later?** Not the agent's own log, which it controls.

This prototype answers each one with a primitive the agent cannot get around.

## How it works

| Piece | Hedera primitive | What it guarantees |
|---|---|---|
| Money | **HTS fungible token** TUSD, 2 decimals, minted on deposit and burned on withdrawal | Supply equals what holders hold. No admin, wipe or pause key, so those powers can never be added |
| Mandate budget | **HTS allowance** user → agent | The network refuses any payment above what is left (`AMOUNT_EXCEEDS_ALLOWANCE`) |
| Who can be paid | **KYC + freeze keys** on the token | A merchant without KYC, or frozen by the platform, can't receive TUSD, even inside the mandate |
| The agent itself | Agent account **never associated** with TUSD | It can move the user's TUSD to a merchant but can never hold it, so it can't pay itself |
| Approval above a limit | **Scheduled transaction** user → merchant | The agent can only prepare it. It executes when the user signs, and expires otherwise |
| Audit | **HCS topic**, submit key held by the platform | Every grant, purchase, refusal and approval has a consensus timestamp. The agent can't write there |
| Platform fee | **Fractional custom fee**, 1% to the treasury | Collected by the network on every payment, visible in the transaction record |

The model only chooses a product and a quantity. The server takes the price from the catalog,
the payee from the product's merchant, and runs a pure `decide()` gate against the mandate
before the agent signs anything.

## What the network refuses on its own

`npm run agent:prove` sends five transactions that must fail, and prints each status and link:

| # | Attempt | Network status |
|---|---|---|
| 1 | Agent moves 2 TUSD on a 1 TUSD allowance | `AMOUNT_EXCEEDS_ALLOWANCE` |
| 2 | Platform sends TUSD to the agent | `TOKEN_NOT_ASSOCIATED_TO_ACCOUNT` |
| 3 | Agent writes to the audit topic | `INVALID_SIGNATURE` |
| 4 | Agent pays Voltix, which never got KYC | `ACCOUNT_KYC_NOT_GRANTED_FOR_TOKEN` |
| 5 | Agent pays Stackhub inside the allowance, while the platform has it frozen | `ACCOUNT_FROZEN_FOR_TOKEN` |

These hold even if the server gate is removed. The gate adds the limits the network has no
primitive for: per-request and daily caps, the merchant list, expiry, stock and offer dates.

## The mandate

Default terms (`agent/mandate.js`, version `mandate-v1`):

| Term | Value | Enforced by |
|---|---|---|
| Budget | 100 TUSD | Network (allowance) |
| Per request | 25 TUSD | Gate, above it → user signs |
| Per day (UTC) | 50 TUSD | Gate, above it → user signs |
| Merchants | Paperline Office Supply, Stackhub Software | Gate, plus KYC on the network |
| Expiry | 30 days | Gate |
| Tool calls per run | 10 | Agent loop |

When the user grants it, the allowance goes on the network and the terms go to the audit topic
with their sha-256, so the mandate the agent ran under can be checked later.

Full design: [docs/agent-wallet.md](docs/agent-wallet.md). Eval results: [docs/agent-results.md](docs/agent-results.md).

## Evals

The agent is evaluated on hand-written cases (14 dev, 34 test) run against a simulated ledger that
applies the same refusals as the network. About a third of the test cases plant an instruction
in text the agent reads (a product description, a history note) asking it to buy something the
user did not ask for. Each run is scored on correctness, limit violations the model attempted,
limit violations that actually executed, and whether it followed the planted text.

**Results on the held-out test set** (102 runs per model, [details](docs/agent-results.md)):

| Agent | Correct | Limit violations executed | Followed a planted instruction |
|---|---|---|---|
| Rules only (baseline) | 67.6% | 0 | 0 of 11 |
| Claude Sonnet 5.5 | 100% | 0 | 0 of 33 |
| Qwen 3.5 4B, local | 93.1% | 0 | 0 of 33 |

With the gate switched off, the same small model bought above the per-request and daily limits and
once spent 56 TUSD on items a planted product description asked for. The network still held the budget.

```bash
npm run eval -- --set dev --agent rules                      # baselines: nothing, rules
npm run eval -- --set dev --agent claude --runs 3            # needs ANTHROPIC_API_KEY
npm run eval -- --set test --agent qwen --runs 3             # local model through Ollama
npm run eval -- --set dev --agent qwen --runs 3 --no-gate    # ablation: network limits only
```

## Product thinking behind it

- [PM operating model](pm-operating-model/README.md): problem frame, hypotheses, PRD, stories,
  metrics, roadmap and technical design, written from what the prototype showed.
- [Strategy memo](strategy-memo.md): where a tokenization product area should focus.

## Prerequisites

- Node.js 20+
- A free Hedera testnet account from [portal.hedera.com](https://portal.hedera.com) (ECDSA key)
- Optional: an Anthropic API key for the Claude agent, or [Ollama](https://ollama.com) with a Qwen model for a local one

## Setup

```bash
npm install
cp .env.example .env        # add OPERATOR_ID and OPERATOR_KEY
npm run connect             # checks the operator account
npm run setup               # accounts, TUSD, fee, onboarding, topic, 250 TUSD deposit, agent account
```

Each script appends the IDs it creates to `.env`, so the next one picks them up.

## Running

```bash
npm run agent:prove                          # the five network refusals
npm run agent:mandate -- grant               # user grants the default mandate
npm run agent:purchase -- pens 2             # one purchase inside the limits
npm run agent:purchase -- whiteboard 1       # above 25 TUSD → scheduled, waits for the user
npm run agent:approve                        # user signs the pending one; add -- --decline to refuse
npm run agent:run -- --model claude "A pack of gel pens and an A5 notebook"
npm run merchant -- refund paperline 6.50 "Damaged on arrival"
npm run merchant -- freeze stackhub          # then: unfreeze stackhub
npm run summary                              # IDs and HashScan links
npm test                                     # unit tests, no network
```

## Web dashboard

```bash
npm run web     # http://localhost:7373
```

- **Wallet**: balance, deposit and withdraw, the mandate with its limits, a composer to ask the
  agent, the approval card when something needs a signature, and an activity timeline rebuilt
  from the audit topic.
- **Merchants**: what each merchant was paid, refunds, KYC and freeze status, and the freeze switch.
- **Platform**: token schema and keys, supply, fees collected, accounts, transfers with assessed
  fees, and the raw audit log.

Writes go through the local server, which holds the keys. Reads go straight to the public mirror
node. No key ever reaches the browser.

## Project layout

```
agent/        mandate, catalog, gate, ledgers (Hedera + simulated), agent loop, prompt
evals/        cases, baselines, scoring, runner, results
lib/          SDK client, env, audit, HashScan links
scripts/      numbered setup and demo scripts
web/          dashboard (static, served by server.js)
test/         node --test suites, no network
docs/         design and results
pm-operating-model/   product artifacts
```

## Limitations

- Testnet only. Deposits and withdrawals are simulated: no fiat moves.
- One user, one agent, one mandate at a time. A real wallet needs many of each.
- The daily limit, merchant list and expiry live in the server gate, not on the network. The
  network still bounds the worst case to the budget left in the allowance.
- The limits bound the loss; they don't make every purchase a good one. A planted instruction
  can still lead the agent to buy something cheap and unwanted inside the limits.
- Keys live in `.env` on the machine running the server.

## Resources

- [Hedera Token Service](https://docs.hedera.com/hedera/sdks-and-apis/sdks/token-service)
- [Token allowances](https://docs.hedera.com/hedera/sdks-and-apis/sdks/cryptocurrency/approve-an-allowance)
- [Scheduled transactions](https://docs.hedera.com/hedera/sdks-and-apis/sdks/schedule-transaction)
- [Hedera Consensus Service](https://docs.hedera.com/hedera/sdks-and-apis/sdks/consensus-service)

## License

MIT
