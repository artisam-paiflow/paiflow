# Alpha round 2 — organiser checklist

Round window: **18 December 2026 – 16 January 2027** (30 days). Target: **50 testers**, about 12 a
week; the 24 December – 1 January holidays fall inside the window. Incentive: **₱100** each
(about ₱5,000 in total). Everything runs on **staging** (`beta.app.paiflow.xyz`), **testnet** only.

Files:

- [`guide.md`](guide.md) and the PDF rendered from
  [`../pdf/alpha-round-2-guide.html`](../pdf/alpha-round-2-guide.html) — what testers follow.
- [`scenario-cards.md`](scenario-cards.md) — 50 cards, one per tester;
  [`scenario-cards.json`](scenario-cards.json) — answer key.
- [`survey.md`](survey.md) — the Google Form to build.

## Before the first tester

- [ ] **Contract expiry.** The On Receive and Pay contract code staging deploys expires on
      **24 December 2026** (checked on testnet, 18 December). Extend it before then, or every new
      deployment fails. The Soroswap XLM/USDC pair and factory expire on **17 January 2027**, one
      day after the window; extend them by 7 January to be safe. The Paiflow factory and swapper
      code last until March 2027. (Planned by the implementation stream; confirm it's done.)
- [ ] **Split contract expiry.** Not yet checked: look up the Split code's expiry from any staging
      deployment that uses Split.
- [ ] **Staging healthy.** `https://beta.app.paiflow.xyz/api/health` shows `ok` for db, redis and
      rpc.
- [ ] **One end-to-end dry run** on staging with a real Freighter wallet: one XLM-only card (for
      example C09) and one conversion card (for example C35), following the PDF exactly.
- [ ] **Survey** built from [`survey.md`](survey.md); its link put into the guide (Markdown and
      HTML) and the PDF re-rendered.
- [ ] **Analytics.** Confirm staging still sends events to PostHog for a signed-in user (#808 is
      open), so each tester's activity can be counted.

## For each tester

1. **Pick the next unused card** and note it against the tester's pseudonym (`tester-NN`) in the
   cohort list ([`../instawards/evidence/alpha-testers.json`](../instawards/evidence/alpha-testers.json)
   or a round-2 equivalent). Don't reuse a card.
2. **Create the account.** `pnpm --silent testers:seed-sql --from N --to N` prints a create-only SQL
   statement and a one-time password; run the statement in the staging database console. Never
   point it at another database.
3. **Send privately** (one message to that tester only): the PDF, their username and password, and
   their card's text. Never post passwords in a shared channel or a GitHub issue.
4. **Follow up** after a few days if no survey has arrived.

## After each submission

- [ ] The recording link opens and has screen plus voice → release ₱100.
- [ ] Move the recording to the team's storage (Loom or Drive) and note the link with the tester.
- [ ] Note the deployment link, how far they got, and the main blocker in one line.

## Weekly

- [ ] Count testers, deployments and signed transactions (`scripts/alpha-metrics.ts` over the
      cohort list).
- [ ] Group the blockers you heard; anything that stops most testers is worth fixing mid-round.
- [ ] Check the Soroswap rate; the cards' USDC amounts assume about 0.587 USDC per XLM and only
      say "about".
- [ ] When Sprint 2's protected swap reaches staging, check the conversion cards (C29–C50) and the
      guide's step 4 still match what testers see.
