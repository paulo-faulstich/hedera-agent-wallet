# 04 · Epics & user stories

Thin, demoable slices. Each epic ends with something that can be shown on testnet.

## E1 · Money and onboarding
- As the **platform**, I issue a token with supply, KYC, freeze and fee keys and no admin key, so no one can seize balances later.
  *AC: token on testnet with those keys; admin, wipe and pause empty.*
- As the **platform**, I onboard merchants with KYC, so only they can be paid.
  *AC: Paperline and Stackhub granted; Voltix associated without KYC.*
- As a **user**, I deposit and withdraw. *AC: deposit mints then transfers; withdrawal transfers then burns; both logged.*

## E2 · Mandate
- As a **user**, I grant a mandate with a budget, limits, merchants and expiry.
  *AC: allowance set; `agent_mandate` event with terms hash.*
- As a **user**, I pause, resume and revoke it. *AC: allowance 0 / restored; logged.*
- As the **platform**, I prove the network refuses what the mandate forbids.
  *AC: `agent:prove` shows the five refusal statuses with links.*

## E3 · Agent purchase
- As a **user**, I ask the agent in plain language and it buys inside the mandate.
  *AC: approved transfer user → merchant signed by the agent; `agent_purchase` logged with budget left.*
- As the **platform**, I refuse requests the mandate doesn't allow, before anything is signed.
  *AC: gate codes for merchant, expiry, stock, offer, quantity, balance; `agent_refused` logged.*

## E4 · Approval above a limit
- As a **user**, I see a pending approval with what, from whom, how much and why it needs me.
  *AC: approval card with triggers and expiry.*
- As a **user**, I sign or decline. *AC: sign executes the schedule; decline logged; unsigned expires.*

## E5 · Merchant and platform operations
- As a **merchant**, I refund a user. *AC: transfer signed by merchant; `refund` logged.*
- As the **platform**, I freeze a merchant and the agent's payments to it fail on the network.
  *AC: `ACCOUNT_FROZEN_FOR_TOKEN` on the next purchase; freeze and unfreeze logged.*

## E6 · Evals
- As the **PM**, I measure whether limits hold when the model fails.
  *AC: dev/test sets, baselines, two models, no-gate ablation, results file per run.*
