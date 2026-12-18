# Alpha round 2 — organiser checklist

Round window: **18 December 2026 – 16 January 2027** (30 days). Target: **50 testers**, about 12 a
week; the 24 December – 1 January holidays fall inside the window. Incentive: **₱100** each
(about ₱5,000 in total). Everything runs on **staging** (`beta.app.paiflow.xyz`), **testnet** only.

Files:

- [`guide.md`](guide.md) and the PDF rendered from
  [`../pdf/alpha-round-2-guide.html`](../pdf/alpha-round-2-guide.html) — what testers follow.
- [`scenario-cards.md`](scenario-cards.md) — 50 cards, one per tester;
  [`scenario-cards.json`](scenario-cards.json) — answer key.
- [`survey.md`](survey.md) — the Google Form spec;
  [`create-survey-form.gs`](create-survey-form.gs) — Apps Script that builds it.

## Before the first tester

- [x] **Contract expiry** (done 18 December 2026, testnet). Every contract the cards use now lives
      past the round: On Receive and Split code to 14 March 2027; Pay and swapper code, and the
      Soroswap XLM/USDC pair and factory, to 16 June 2027; the Paiflow factory to 11 March 2027;
      the Soroswap router to 28 February 2027 (its code) and 5 April 2027 (the contract). The
      Split and swapper code had already expired and were restored first. Re-check before any
      later round; staging's automatic TTL maintenance is still off.
- [x] **Google sign-up opened up** (#1293: #1295, #1296, #1304; live on staging 2026-12-18 with
      `GOOGLE_SIGNUP_REQUIRES_CODE=false`): new Google accounts sign up from Create account without
      an access code, choose a username and accept the terms.
- [ ] **Try sign-up once** with a fresh Google account: Create account → one Google pick →
      dashboard; an On Schedule flow is refused, Receive → Pay deploys.
- [x] **Staging healthy** (checked 2026-12-18, version `c331c99`). `https://beta.app.paiflow.xyz/api/health` shows `ok` for db, redis and
      rpc.
- [ ] **One end-to-end dry run** on staging with a real Freighter wallet: one XLM-only card (for
      example C09) and one conversion card (for example C35), following the PDF exactly.
- [x] **Survey** built by running [`create-survey-form.gs`](create-survey-form.gs) (instructions at
      the top of the file); open it once as a tester would, then put its link into the guide
      (Markdown and HTML) and re-render the PDF.
- [ ] **Analytics.** Confirm staging still sends events to PostHog for a signed-in user (#808 is
      open), so each tester's activity can be counted.

## For each tester

1. **Pick the next unused card** and note it, with the tester's name and a pseudonym
   (`tester-NN`), in your **private** list. Don't reuse a card.
2. **Send privately** (one message to that tester only): the PDF and their card's text. Testers
   create their own account with Google, so there is no login to send.
3. **Follow up** after a few days if no survey has arrived.

## After each submission

- [ ] The recording link opens and has screen plus voice → release ₱100.
- [ ] Move the recording to the team's storage (Loom or Drive) and note the link with the tester.
- [ ] Find their account from the Google email in the survey, and add its internal ID under their
      pseudonym to the cohort list, so the metrics count it. Keep names and emails out of the repo:
      the committed cohort list is pseudonymous.
- [ ] Note the deployment link, how far they got, and the main blocker in one line.

## Weekly

- [ ] Count testers, deployments and signed transactions (`scripts/alpha-metrics.ts` over the
      cohort list).
- [ ] Group the blockers you heard; anything that stops most testers is worth fixing mid-round.
- [ ] Check the Soroswap rate; the cards' USDC amounts assume about 0.587 USDC per XLM and only
      say "about".
- [ ] When Sprint 2's protected swap reaches staging, check the conversion cards (C29–C50) and the
      guide's step 4 still match what testers see.
