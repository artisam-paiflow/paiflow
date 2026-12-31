# Week 3 — 28 December 2026 – 2 January 2027

**Window:** 28 December 2026 – 2 January 2027 · **Focus:** D3 — Quote-Bound Transactions

**Deliverable:** [D3 — Quote-Bound Transactions](deliverables/d3.md) · **Evidence:** [evidence index](evidence/README.md)

_Closed on 31 December 2026, before the end of its window. D3 is complete and evidenced._

## Summary

**The payer now approves a quote before signing.** The payment page of a Receive XLM → Swap → Pay USDC flow has been
rebuilt around a live quote, and it is on [staging](https://beta.app.paiflow.xyz). It was tested, and used on a phone with a real wallet.

- **A quote for each payment.** Before signing, the payer sees what they pay, who is paid, the least the recipient gets, the
  estimate, the time left, the network and the contracts. The wallet is asked to sign only after **Approve and sign**.
- **An expired quote can't be signed.** A quote is valid for 50 seconds. The page counts down, warns in the last 15
  seconds, and replaces the button with **Get a new quote** 5 seconds before the end.
- **A new quote shows what changed**, beside the previous one, and always needs a new approval.
- **What is shown is what is signed.** In the integration test every previewed value matches the transaction that the wallet is given, or
  the payment stored for it.
- **The old way is closed.** Paiflow no longer prepares or sends a plain `deposit`, with no quote and no minimum, for these flows.
- **Swap → Split is not covered.** Those flows, and all others, keep the page they had.
- **Tests.** The D3 run passed 765 tests with none failing. The full suite passed 9,488, with 28 skipped and none failing.
- **Two runs on testnet, through the app.** The owner made two payments on the finished page, on an Android phone with Freighter:
  [`dd180b7d…8eb885`](https://stellar.expert/explorer/testnet/tx/dd180b7d6af0d04ef9ea0ba49d48c299ed14690b4e6ace2b7de9866f588eb885) and [`ad73c4b5…618374`](https://stellar.expert/explorer/testnet/tx/ad73c4b5255475793ec92c2a0771aab722ee1a31a0bb7ab480424fb67b618374). The recipient got more than the signed minimum both times. Three
  signing requests along the way ended without a signature; none of them led to a second payment.
- **Also, three earlier phone payments.** They were made on 29 December with Freighter, on an earlier build of the page without the countdown or the
  price comparison: [`fb1ec009…c4f090`](https://stellar.expert/explorer/testnet/tx/fb1ec0093b84668c21bb655b9a679ee6d54ad5f7004971e44c6f67d016c4f090), [`c5f7cc3d…245601`](https://stellar.expert/explorer/testnet/tx/c5f7cc3d78d23a67ae25bcb48049c729264eb7b19c406df68106d49607245601) and [`9fe72fed…980766`](https://stellar.expert/explorer/testnet/tx/9fe72feddb01bb31108b6ba3b887825d74bccca1f2119992c0e039e430980766). They are extra proof, and are not the two runs that the SOW asks for.

**Not tested yet** on the finished page: Lantern and iPhone with a real wallet.

## Changelog

Generated at the week's close on 31 December (`pnpm instawards:changelog`) from the history prepared for the
public repository, which is published together with this page, then sorted into two tables. It includes everything merged up to
#1425. Later merges go in the [week 4](week-4.md#changelog) changelog. The merge that closes this report is not listed, as in
weeks 1 and 2.

### Deliverable 3: Quote-Bound Transactions

| Date       | Change                                                                                | Issues | Commit                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------- |
| 2026-12-30 | docs(instawards): D3 evidence and week 3 report                                       | #1400  | [`28782e6`](https://github.com/artisam-paiflow/paiflow/commit/28782e66012db25295cfaafe8cd22fd8d02d63c4) |
| 2026-12-29 | fix(payments): refuse the plain deposit on the old trigger routes for protected swaps | #1399  | [`9cf3ea1`](https://github.com/artisam-paiflow/paiflow/commit/9cf3ea1e66d8ab16110f7a2c28e1f3a525fec099) |
| 2026-12-29 | feat(payments): quote countdown, re-quote and price change on the swap payment page   | #1398  | [`54ea9ac`](https://github.com/artisam-paiflow/paiflow/commit/54ea9ac7cb83f1e033efd17a6666dfd33b03f84e) |
| 2026-12-28 | feat(payments): approve a live quote before paying a protected swap                   | #1397  | [`266d878`](https://github.com/artisam-paiflow/paiflow/commit/266d8786394a2e052b1b5aed0e809d35eaebc30b) |
| 2026-12-28 | feat(swap): return quote terms and prove a swap payment's final result                | #1396  | [`831c3d7`](https://github.com/artisam-paiflow/paiflow/commit/831c3d7384f6940fcebfb67b6078cbe67a9a58a5) |
| 2026-12-28 | docs(design): quote approval on the payment page                                      | #1395  | [`c5c4e12`](https://github.com/artisam-paiflow/paiflow/commit/c5c4e12fba3ec6cb8dd74bbd3f25474342b7fee0) |

### Maintenance and improvements

Work on Paiflow outside this week's deliverable. It is unbilled and isn't part of the D3 claim.

Sunday 27 December counts toward this week. The four merges of 26 December landed after the week 2 changelog was
closed, so they are listed here.

| Date       | Change                                                                          | Issues | Commit                                                                                                  |
| ---------- | ------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------- |
| 2026-12-31 | chore(deps): fix ws and js-yaml audit advisories                                | #1425  | [`b549427`](https://github.com/artisam-paiflow/paiflow/commit/b5494274cc35121135772a04efc67ffbef58a320) |
| 2026-12-30 | docs(alpha-round-2): add the privacy checkbox and match the guides to it        | #1423  | [`c639a76`](https://github.com/artisam-paiflow/paiflow/commit/c639a765ff9f79c268e8d1221f3859d5b7f06348) |
| 2026-12-30 | chore(deps): fix ua-parser-js and minimatch audit advisories                    | #1420  | [`48a2274`](https://github.com/artisam-paiflow/paiflow/commit/48a2274bea670a032c5b6d86f1757fa6bbe1ef0e) |
| 2026-12-30 | docs(alpha-round-2): record that both guide PDFs are replaced on Drive          | #1418  | [`625c12c`](https://github.com/artisam-paiflow/paiflow/commit/625c12ce9398018c5191a6585c82e8720ee8120e) |
| 2026-12-30 | docs(instawards): bring the week 3 changelog up to 30 December                  | #1417  | [`5e7f6fc`](https://github.com/artisam-paiflow/paiflow/commit/5e7f6fc72cc5127036451fa04b015daf8e1d08bb) |
| 2026-12-30 | docs(alpha-round-2): ask testers to answer the questions, not just read them    | #1416  | [`90cc8da`](https://github.com/artisam-paiflow/paiflow/commit/90cc8dacd53d2d3d3a102de55300c213a33f28a9) |
| 2026-12-30 | docs(alpha-round-2): cover the quote payment page and the current USDC rate     | #1414  | [`c6e3d60`](https://github.com/artisam-paiflow/paiflow/commit/c6e3d609bad81e31264c4bc73306e16569f4e068) |
| 2026-12-29 | docs(alpha-round-2): add the tech background question to the survey             | #1409  | [`96c5d37`](https://github.com/artisam-paiflow/paiflow/commit/96c5d37f0e3965cf1062f27888de1971da369900) |
| 2026-12-29 | docs: remove FEU Tech working notes and ignore temp-memory.md everywhere        | #1407  | [`818b166`](https://github.com/artisam-paiflow/paiflow/commit/818b166cd374da323dc25009836b87f5aaca09b6) |
| 2026-12-28 | docs(alpha-round-2): end the round on 9 January and allow reusing cards         | #1406  | [`6105ffc`](https://github.com/artisam-paiflow/paiflow/commit/6105ffcb2c2a1df9f46e4917caad54943b6c86fa) |
| 2026-12-28 | docs(alpha-round-2): point testers to the tutorial video                        | #1405  | [`9a89ed8`](https://github.com/artisam-paiflow/paiflow/commit/9a89ed889dea023aabea490860bb0915b1f9de76) |
| 2026-12-27 | docs(alpha-round-2): draft the Android phone guide and correct the laptop guide | #1390  | [`d050c47`](https://github.com/artisam-paiflow/paiflow/commit/d050c4758e2379d4582d03e5707b1701d0cf4b21) |
| 2026-12-27 | fix(dashboard): show recent deployments as cards on phones                      | #1392  | [`57d32f2`](https://github.com/artisam-paiflow/paiflow/commit/57d32f2366a25498b4b0fa5da72e86b09e48d7a5) |
| 2026-12-27 | fix(wallet): show the payment page's wallet step and notice an expired request  | #1387  | [`4ae91a4`](https://github.com/artisam-paiflow/paiflow/commit/4ae91a416d318a90023306ac3f09c0e61013c1c2) |
| 2026-12-27 | fix(wallet): keep a refused phone connection on screen and offer it again       | #1356  | [`bc33736`](https://github.com/artisam-paiflow/paiflow/commit/bc33736219cd72727048dbd42db807d9755998d5) |
| 2026-12-27 | fix(wallet): don't hold a transaction the extension was never asked to sign     | #1384  | [`bc151a9`](https://github.com/artisam-paiflow/paiflow/commit/bc151a91973c74523604158ff53768a459a8d7af) |
| 2026-12-27 | feat(wallet): reuse an approved wallet connection on every signing screen       | #1370  | [`2d5c80c`](https://github.com/artisam-paiflow/paiflow/commit/2d5c80ca8c37ba760fc1ba1656d938508985cad2) |
| 2026-12-27 | fix(admin): name the user and check the length when resetting a password        | #1381  | [`fdf7cec`](https://github.com/artisam-paiflow/paiflow/commit/fdf7cec7a77126bcfaef5e2b5be62ba16ec4a6bd) |
| 2026-12-27 | fix(deploy): keep the deploy page and error toasts within the phone's width     | #1374  | [`bba0ff3`](https://github.com/artisam-paiflow/paiflow/commit/bba0ff3860c37297533c08f33d926ca46a0a44a1) |
| 2026-12-27 | fix(deploy): make the payment wallet list readable in Safari                    | #1373  | [`d5397f7`](https://github.com/artisam-paiflow/paiflow/commit/d5397f7f152950464d2cd08744d54e13dd5bfed3) |
| 2026-12-27 | fix(auth): make the password reset form work under the CSP                      | #1371  | [`06a5a6d`](https://github.com/artisam-paiflow/paiflow/commit/06a5a6dd53748fadbed53ba0e32c2d4a75c375ca) |
| 2026-12-27 | fix(deploy): never rewrite the payment amount someone types                     | #1372  | [`0be52bc`](https://github.com/artisam-paiflow/paiflow/commit/0be52bca46ce6f79394577216bc307f5bbb429a4) |
| 2026-12-27 | fix(admin): show usernames on phones and confirm role changes and deactivation  | #1375  | [`22c6730`](https://github.com/artisam-paiflow/paiflow/commit/22c6730fd70e911d94ff4f038345fb1e7c13f46e) |
| 2026-12-26 | fix(deploy): release a deploy proven to have expired unsigned                   | #1368  | [`24e7954`](https://github.com/artisam-paiflow/paiflow/commit/24e79543ab624b3988db9b0e80bb89f158046509) |
| 2026-12-26 | feat(builder): pin the Blocks panel open by default on desktop                  | #1367  | [`89dd30e`](https://github.com/artisam-paiflow/paiflow/commit/89dd30e683a5dbe981d7b45dee237d71f4e34081) |
| 2026-12-26 | docs(alpha-round-2): raise the reward to ₱200 and the referral to ₱100          | #1366  | [`05d9d5c`](https://github.com/artisam-paiflow/paiflow/commit/05d9d5c339d78f4ae7f574d247c1f5e87cbc6475) |
| 2026-12-26 | chore(deps): update axios to 1.22 for GHSA-26pv-57r2-4g6r                       | #1364  | [`32f36c7`](https://github.com/artisam-paiflow/paiflow/commit/32f36c71714a7a52b7bc58b91151b8af07e6de57) |

## Statement of Work progress

The week's planned work from SOW §5.1. The full table lives on the
[D3 page](deliverables/d3.md#traceability).

| SOW clause (§5.1 week 3)                                                                                     | Deliverable              | Status    | Evidence                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------ | ------------------------ | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build quote approval at payment time.                                                                        | [D3](deliverables/d3.md) | Evidenced | [01](evidence/d3/01-payment-page-tests.txt), [02](evidence/d3/02-page-with-server-tests.txt), [14](evidence/d3/14-app-payment-1.txt), [15](evidence/d3/15-app-payment-2.txt)                       |
| Extend the preview (amount, recipient, estimate, approved minimum, expiry countdown, network, contract IDs). | [D3](deliverables/d3.md) | Evidenced | [01](evidence/d3/01-payment-page-tests.txt), [03](evidence/d3/03-quote-terms-tests.txt), [10](evidence/d3/10-fresh-quote.png), [15](evidence/d3/15-app-payment-2.txt)                              |
| Block signing on expired quotes, add re-quote and highlight price changes.                                   | [D3](deliverables/d3.md) | Evidenced | [07](evidence/d3/07-test-map.md), [01](evidence/d3/01-payment-page-tests.txt), [11](evidence/d3/11-expiring-quote.png), [12](evidence/d3/12-expired-quote.png), [13](evidence/d3/13-new-quote.png) |
| Bind the approved values into the signed transaction.                                                        | [D3](deliverables/d3.md) | Evidenced | [02](evidence/d3/02-page-with-server-tests.txt), [14](evidence/d3/14-app-payment-1.txt), [15](evidence/d3/15-app-payment-2.txt)                                                                    |
| Write UI and integration tests, and run the full flow through the app on testnet at least twice.             | [D3](deliverables/d3.md) | Evidenced | Tests: [07](evidence/d3/07-test-map.md), [08](evidence/d3/08-full-suite.txt). Two runs: [14](evidence/d3/14-app-payment-1.txt), [15](evidence/d3/15-app-payment-2.txt)                             |

Status values: Not started · In progress · Done · **Evidenced** (done _and_ proven by a public
link).

Expected output (SOW §5.1): The approved-quote flow working in the app. Screenshots of each state (fresh, expiring (countdown near zero), expired, re-quoted). Test results. At least two testnet hashes for runs through the app.

## Evidence added

Test results and records added this week, all listed in the [evidence index](evidence/README.md) and the
[D3 evidence folder](evidence/d3/README.md).

| Item                                                                                                                                                           | Type                               | Link                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Test map: each SOW §6.1 and §6.3 test, by name                                                                                                                 | Index of test results              | [07](evidence/d3/07-test-map.md)                                                                                                                                                                                                                                                                                                                   |
| The payment page; the page with the real server; quote terms; payment status and the old routes; older test files that D3 changed                              | Test results                       | [01](evidence/d3/01-payment-page-tests.txt), [02](evidence/d3/02-page-with-server-tests.txt), [03](evidence/d3/03-quote-terms-tests.txt), [04](evidence/d3/04-status-and-old-route-tests.txt), [05](evidence/d3/05-extended-test-files.txt)                                                                                                        |
| The same run in JUnit format; the full test suite                                                                                                              | Test results                       | [06](evidence/d3/06-d3-tests.junit.xml), [08](evidence/d3/08-full-suite.txt)                                                                                                                                                                                                                                                                       |
| **Extra proof:** three phone payments on an earlier build of the page                                                                                          | Transactions, records              | [09](evidence/d3/09-phone-payments-earlier-build.txt)                                                                                                                                                                                                                                                                                              |
| The page on staging: fresh, expiring, expired and re-quoted                                                                                                    | Screenshots                        | [10](evidence/d3/10-fresh-quote.png), [11](evidence/d3/11-expiring-quote.png), [12](evidence/d3/12-expired-quote.png), [13](evidence/d3/13-new-quote.png)                                                                                                                                                                                          |
| Two payments through the finished page: 10 XLM swapped, minimum 3.6635863 USDC signed, 3.7005922 paid; 5 XLM swapped, minimum 1.8317457 signed, 1.8502481 paid | Transactions, records, screenshots | [`dd180b7d…8eb885`](https://stellar.expert/explorer/testnet/tx/dd180b7d6af0d04ef9ea0ba49d48c299ed14690b4e6ace2b7de9866f588eb885), [14](evidence/d3/14-app-payment-1.txt); [`ad73c4b5…618374`](https://stellar.expert/explorer/testnet/tx/ad73c4b5255475793ec92c2a0771aab722ee1a31a0bb7ab480424fb67b618374), [15](evidence/d3/15-app-payment-2.txt) |

## Metrics

The SOW §6.3 targets D3 answers, also on the [handoff page](handoff.md#success-metrics).

| Metric                                        | Target                  | Result | Evidence                                                                          |
| --------------------------------------------- | ----------------------- | ------ | --------------------------------------------------------------------------------- |
| Expired quotes signable in the app            | 0 (UI test)             | 0      | [07](evidence/d3/07-test-map.md), [01](evidence/d3/01-payment-page-tests.txt)     |
| Previewed values match the signed transaction | 100% (integration test) | 100%   | [07](evidence/d3/07-test-map.md), [02](evidence/d3/02-page-with-server-tests.txt) |

[How the two results are counted](deliverables/d3.md#how-the-sow-wording-is-read) is on the D3 page.

## Decisions

Owner decisions made on 28 December, before the design was written, unless a date is given. The
[design record](https://github.com/artisam-paiflow/paiflow/blob/develop/docs/design/2026-12-28-quote-approval.md#owner-decisions-2026-12-28)
has the reasoning.

- **The quote comes after connecting the wallet.** The payment is prepared first and its stored values are shown for approval.
- **A quote stays valid for 50 seconds.** Confirmed on 29 December, after three phone payments took about 21, 30 and under
  10 seconds.
- **The payer can't change the minimum.** They approve it or don't pay.
- **The recipient's guaranteed minimum is the main figure,** with the swap's minimum beside it when they differ.
- **Swap → Split stays on the plain `deposit`.** The SOW covers Receive XLM → Swap → Pay USDC only.
- **The first part of the page was released alone** (29 December), for the timing check on a phone. The rest was
  released later that day.

## Issues found and fixed

- **A quote could reach the wallet after it expired**, if the page was paused at the wrong moment. The review of #1397 found it
  before release. The clock is now checked again just before the wallet is asked. One moment inside Freighter's own connection
  [can't be covered](deliverables/d3.md#how-the-sow-wording-is-read).
- **A payer whose quote expired in the wallet could not have paid again from that browser**, because the server could not prove that the
  payment had expired. Fixed in #1396.
- **The confirmed payment was easy to miss on a phone.** It now has a large icon and one line with what was paid (#1398).
- **Freighter's phone app sometimes opened with nothing to approve.** Closing and reopening it helped. The page now says so (#1398). A
  stuck earlier request is the likely cause, not a proven one.
- **Five findings from a desktop test with a stand-in wallet**, such as **Get a new quote** being off screen and unclear error
  messages, were fixed in #1398.
- **An owner-only "invoke" QR link still held a plain `deposit`** for these flows. It is now refused (#1399).

**Seen on 30 December, not explained:** two signing requests on the phone ended without a signature, one of them reported as
"Transaction cancelled in your wallet" about two seconds after leaving the page. The owner says they did not cancel
them, and the cause is not known. It did not come back in an extra 5 XLM payment a few minutes later
([`5c6f8c13…558853`](https://stellar.expert/explorer/testnet/tx/5c6f8c139e7d5f9b3fb3e8d3a58fa3d06a44f35c177f7a1971ffdbfc7a558853)). The page kept the quote while it was valid, and nothing was paid twice ([14](evidence/d3/14-app-payment-1.txt),
[15](evidence/d3/15-app-payment-2.txt)).

Follow-ups outside D3: #452, #1401 and #1412, described on the [D3 page](deliverables/d3.md#notes).

## Next week

[Week 4](week-4.md): D4.
