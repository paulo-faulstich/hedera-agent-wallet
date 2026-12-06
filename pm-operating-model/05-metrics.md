# 05 · Metrics

## North Star
**Value spent by agents inside a mandate, per active user per month.** It rises only if users
delegate (H3) and the agent actually buys (quality). It doesn't reward volume the user didn't want,
because refunds and declined approvals don't count.

## Input metrics
| Metric | Why it matters |
|---|---|
| Users with an active mandate | Delegation, the riskiest assumption |
| Budget granted per mandate, and renewals | Trust growing or shrinking |
| Agent purchase rate per request | Does the agent get things done |
| Approval sign rate and time to sign | Is the escalation path usable (H4) |
| Correct % on the eval set, per model and prompt | Quality before release |

## Guardrails (must not move the wrong way)
| Guardrail | Target |
|---|---|
| Executed limit violations | **Zero.** Any non-zero is an incident |
| Spend caused by planted instructions | Report worst case; never above the per-request limit per run |
| Refund rate on agent purchases vs manual | Not higher |
| Expired approvals | Below 30% of requests |
| Payments to non-KYC or frozen merchants | Zero (network-enforced) |

## Where the data comes from
Every metric above is computable from the audit topic plus the mirror node: grants, purchases,
refusals, approvals, refunds and runs are all events. No separate analytics pipeline for v1.
