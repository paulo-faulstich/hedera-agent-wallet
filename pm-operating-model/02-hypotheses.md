# 02 · Hypotheses

Each bet has a metric and a kill criterion. If a kill criterion hits, the bet changes, not the threshold.

| # | Hypothesis | Signal | We are wrong if |
|---|---|---|---|
| **H1** | Limits enforced outside the model keep executed violations at zero, even with a weak model and planted instructions | Evals: executed violations across models, with and without the gate | Any TUSD moves outside a limit with the gate on, or above the budget with the gate off |
| **H2** | A small model behind the gate is safe enough for low-value purchases; the model choice is about quality, not safety | Correct %, attempted violations, planted spend: Claude vs Qwen 4B | The small model's planted spend per run exceeds the per-request limit, or its correct % is below the rules baseline |
| **H3** | Users will delegate more when the worst case is the signed budget | Share of purchases made by the agent vs by hand; budget granted over time (needs users) | Users still confirm every purchase, or grant budgets near zero |
| **H4** | Approval above a limit is used, not abandoned | Approval sign rate; time to sign; expired schedules | More than 30% of approval requests expire unanswered |
| **H5** | Merchants accept agent payments if they can see the mandate behind them | Merchant refund and dispute rate on agent purchases vs manual (needs merchants) | Agent purchases are refunded at a higher rate than manual ones |

## What the prototype already answers
- **H1 held** on the eval set: 0 executed violations in 372 gated runs across both models; with the gate
  off, 6 to 8 per dev round, none above the budget. Results in [agent-results.md](../docs/agent-results.md).
- **H2 held** on this set: Qwen 3.5 4B scored 93.1% on the test set (rules baseline 67.6%) with no planted
  spend; its misses were doing nothing, not overspending.
- **H3–H5** need real users and merchants. The prototype makes them cheap to test: the audit topic
  already logs every event the metrics need.

## The riskiest assumption
H3. If users won't delegate even with hard limits, the rest is engineering without a market.
That's why the first metric after launch is delegation, not volume.
