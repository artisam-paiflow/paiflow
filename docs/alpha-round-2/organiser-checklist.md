# Alpha round 2 — organiser checklist

Round window: **18 December 2026 – 9 January 2027** (23 days). Target: **50 testers**, about 15 a
week; the 24 December – 1 January holidays fall inside the window. Reward: **₱200** each, plus
**₱100** to the referrer for each person they referred who finishes. Budget: at most about ₱15,000
(50 × ₱200, plus ₱100 each if all 50 were referred). Everything runs on **staging**
(`beta.app.paiflow.xyz`), **testnet** only.

Files:

- [`guide.md`](guide.md) and the PDF rendered from
  [`../pdf/alpha-round-2-guide.html`](../pdf/alpha-round-2-guide.html) — what testers follow.
- [`guide-mobile.md`](guide-mobile.md) and
  [`../pdf/alpha-round-2-guide-mobile.html`](../pdf/alpha-round-2-guide-mobile.html) — the Android phone
  version (see [Android phone testers](#android-phone-testers)).
- [`scenario-cards.md`](scenario-cards.md) — 50 cards; a card can be given out again;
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
- [x] **Try sign-up once** with a fresh Google account (done 18 December 2026, during the C09 dry
      run): Create account → one Google pick → dashboard. The new account was marked
      wallet-signed-only, and its Receive → Split flow deployed.
  - [ ] An On Schedule flow is refused for that account. Not checked live yet; the limit comes off
        for every Google account once #1326 ships, and then this step goes.
- [x] **Staging healthy** (checked 2026-12-18, version `c331c99`). `https://beta.app.paiflow.xyz/api/health` shows `ok` for db, redis and
      rpc.
- [x] **End-to-end dry runs** on staging with a real Freighter wallet, following the PDF exactly:
  - [x] **XLM-only card C09** (done 18 December 2026): Receive 20 XLM → Split 70 / 30. Deployment
        `efcab427-5d5b-424b-8d80-5e1acea160fc` confirmed; each payment gave Recipient A exactly
        14 XLM and Recipient B exactly 6 XLM, and the deployment page showed both events. It was
        paid twice; the extra payment came from the person running the test, not from the app.
  - [x] **Conversion card C35** (done 21 December 2026): Receive 20 XLM → convert to USDC →
        Split 80 / 20. Deployment `a18135c9-b2a8-4f14-bd90-71a235bf589d` confirmed; the payment
        converted 20 XLM into 11.5846335 USDC, and Recipient A received 9.2677068 USDC and
        Recipient B 2.3169267 USDC, exactly 80 / 20. The card said "about 9.39 / 2.35": the rate
        that day was about 0.579 USDC per XLM, against the 0.587 the cards assumed then.
- [ ] **Release the conversion cards C29–C50.** Until then, send only cards C01–C28. The money
      moves correctly, but two display bugs would mislead testers: the English Preview describes
      only the first step, so no conversion card can reach the guide's "you're done when the
      preview describes your card" (#1328), and Live events show the XLM paid in as the USDC paid
      out (#1329). Once both are fixed, dry-run one card that pays a fee before converting (C41)
      before releasing them.
- [x] **Survey** built by running [`create-survey-form.gs`](create-survey-form.gs) (instructions at
      the top of the file); open it once as a tester would, then put its link into the guide
      (Markdown and HTML) and re-render the PDF.
- [x] **Tutorial question in the live survey** (done 28 December 2026): "Did you watch the tutorial
      video?" (question 10 in [`survey.md`](survey.md)). Added by hand, because the script only creates
      new forms. The 10 responses already in don't have an answer to it.
- [x] **Tech background question in the live survey** (done 29 December 2026): "Do you have a tech
      background?" (question 5 in [`survey.md`](survey.md)). Also added by hand. The 11 responses
      already in don't have an answer to it.
- [x] **Privacy checkbox in both live forms** (added by hand 30 December 2026): required, first in the
      survey ([`survey.md`](survey.md)) and last in the sign-up form. The sign-up form's phone number is
      now optional.
- [ ] **If a tester asks, delete our copies of their data**, as both forms promise: their sign-up, survey
      answers and recording, in Google Forms and its sheets, Drive, Loom, local folders and your
      private list.
- [x] **Both PDFs pinned** (done 28 December 2026): the group's pinned welcome message links to the laptop and
      Android phone PDFs on Drive.
- [x] **Analytics** (checked 18 December 2026, during the C09 dry run). Staging sends events to
      PostHog for a signed-in user, and the privacy checks from #808 pass, so each tester's activity
      can be counted. #808 itself is still open.

## Android phone testers

**Open to testers since 28 December 2026.** The owner released the phone guide with the last two boxes still
open. Setup isn't recorded, so ask the first phone testers directly how installing the app and creating the wallet
went; their recordings show whether they finish without help. iPhones aren't part of this round.

- [x] **XLM-only card C09 on a phone** (done 27 December 2026, staging `761a38d`, Android 16, Chrome 159,
      Freighter 1.33.30): built, deployed and paid on the phone. Deployment
      `794865fb-1ccc-46c6-bb4f-e3c1ca4598aa`; 20 XLM paid out exactly 14 and 6. It was driven by someone who
      knows the steps, with existing recipient accounts.
- [x] **Phone fixes on staging** (27 December 2026, `330fe9a`): connecting while Freighter is starting (#1356) and
      the payment page (#1387). Step 4 was rechecked there with a 1 XLM payment, split exactly 0.7 and 0.3.
- [x] **Card C01 built by touch** (27 December 2026): deleting, adding and connecting blocks works, and so does
      a third block. It wasn't deployed.
- [x] **Parts 1.4 and 1.5** of the phone guide followed in the app (27 December 2026): adding, funding, renaming and
      copying the address all work.
- [x] **Freighter's testnet warning** (27 December 2026): the owner saw **Proceed with caution** and the **Continue**
      button while approving, as steps 3 and 4 say.
- [ ] Parts 1.1 and 1.2 (installing the app and creating the first wallet). The wording comes from the app's
      source, not from a run.
- [ ] One new tester finishes the phone guide without help.

Phone testers can get any released card, **C01–C28**. The phone guide's step 4 covers the quote page that
C29–C34 get, but its setup doesn't add USDC to the recipients yet. Add that before giving a phone tester
any conversion card.

## How a tester joins

1. **Sign-up form.** You or a referrer share the alpha sign-up form (a Google Form; responses land
   in a spreadsheet in the team's Drive).
2. **WhatsApp group.** After submitting the form, the tester sees the group's invite link and joins.
   Some people can't join the group. The form gives them the guide links too, so compare the sign-up sheet
   with the group and send a card to anyone missing.
3. **Guide.** The group's pinned welcome message carries both PDF guides, laptop and Android phone, so
   every tester gets them there.
4. **Scenario card.** You send each tester their own card privately (see below).
5. **Account.** Testers create their own account with Google from Create account on
   `beta.app.paiflow.xyz`, so there is no login to send.

The sign-up form and group links are kept with the organiser, outside the repo. Don't commit either
of them: the form's confirmation page shows the group's invite link, so anyone holding the form
link can join the group. The survey link is the exception: it is in the guide and the PDF, because
testers need it.

## For each tester

1. **Pick the next unused card** and note it, with the tester's name and a pseudonym
   (`tester-NN`), in your **private** list. Once every released
   card has gone out, give them out again, to people unlikely to compare notes.
2. **Send privately** (one message to that tester only): their card's text. Tell them which
   pinned guide to use: laptop or Android phone. Phone testers get cards C01–C28 only.
3. **Follow up** after a few days if no survey has arrived.

## After each submission

- [ ] The recording link opens and has screen plus voice → release ₱200.
- [ ] **Referral:** look up the tester in the sign-up spreadsheet. If **Who referred you?** names a
      real person other than the tester, send that person ₱100 now, once per tester referred, and
      note it in your private list. Same rule as the tester's own reward: a submitted survey and a
      working recording, however far they got. A sign-up alone earns nothing. The referrer
      doesn't have to be a tester.
- [ ] Move the recording to the team's storage (Loom or Drive) and note the link with the tester.
- [ ] Find their account from the Google email in the survey, and keep its saved PostHog evidence, so its
      internal ID can go into the cohort list [after the round](#after-the-round-after-9-january-2027).
- [ ] Note the deployment link, how far they got, and the main blocker in one line.

## Weekly

- [ ] Group the blockers you heard; anything that stops most testers is worth fixing mid-round.
- [ ] Check the Soroswap rate; the cards' USDC amounts assume about 0.372 USDC per XLM (measured
      29 December 2026) and only say "about".
- [x] When Sprint 2's protected swap reaches staging, check the conversion cards (C29–C50) and the
      guide's step 4 still match what testers see (done 29 December 2026). Cards **C29–C34** now get a
      new payment page, with a quote to approve within 50 seconds and no **CONFIRM AMOUNT** button.
      Every other card, C35–C50 included, keeps the old page. Step 4 of both guides now has a version for
      each. The USDC amounts on C29–C50 were lowered from about 0.587 to about 0.372 USDC per XLM. No
      card's story, XLM amount or recipients changed.
- [x] **Both PDFs replaced on Drive** (done 30 December 2026, after
      [#1416](https://github.com/webnxt-2030/pinkraft/pull/1416)): the links in the group now open the merged
      [`alpha-round-2-guide.pdf`](../alpha-round-2-guide.pdf) and
      [`alpha-round-2-guide-mobile.pdf`](../alpha-round-2-guide-mobile.pdf). For later changes, use **Manage
      versions** on the same files, so the links keep working.
- [x] **Both PDFs replaced on Drive again** (done 30 December 2026, after
      [#1423](https://github.com/webnxt-2030/pinkraft/pull/1423)), with **Manage versions**. Two lines changed in
      each, to match the forms: the recording, and who sees the survey answers. The same links now open the
      merged files.
- [ ] **Owner, if a conversion card (C29–C50) already went out or was printed:** send its new text. The USDC
      amounts on the old one are too high.

## After the round (after 9 January 2027)

- [ ] **Count testers, deployments and signed transactions**, once. Build a round 2 cohort list from the
      testers' internal account IDs, under their pseudonyms, in its own file, separate from round 1's
      [`alpha-testers.json`](../instawards/evidence/alpha-testers.json). Keep names and emails out of the repo.
      Then run `scripts/alpha-metrics.ts` with `--cohort` pointing to the new file.
