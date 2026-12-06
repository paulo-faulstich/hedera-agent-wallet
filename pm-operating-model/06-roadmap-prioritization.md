# 06 · Roadmap & prioritization

Sequenced by risk: prove the limits hold before making the agent better or the product bigger.

## Now (built)
- Token, onboarding, deposit/withdraw (E1)
- Mandate on the network, five refusals proven (E2)
- Agent purchase through the gate (E3)
- Approval as a scheduled transaction (E4)
- Refunds and freeze (E5)
- Eval harness with planted instructions and baselines (E6)

## Next
- Run the models and the ablation; publish results (H1, H2)
- Approval UX test with 5–10 people: what do they need to see before signing? (H4)
- Mandate templates per use case (office supplies, software seats) with sensible defaults
- Per-merchant limits inside one mandate

## Later
- Daily limit on the network (daily allowance reset), if server compromise becomes the main risk
- Several agents per user with separate mandates
- Merchant view of the mandate behind each payment (H5)
- Business wallets with roles: who can grant, who approves

## How it was prioritized
1. **Kill risk first.** If limits don't hold without the model, nothing else matters. That's why
   the network refusals and the eval harness came before UI polish.
2. **Smallest thing that shows the claim.** Two merchants, one user, one agent. A third merchant
   exists only to show a refusal.
3. **Say no to features that hide the claim.** No agent framework, no recurring pulls, no
   marketplace. Each would add surface without testing a hypothesis.
