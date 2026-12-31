# Week 2 — 21–26 December 2026

**Window:** 21–26 December 2026 · **Focus:** D2 — Verified Payments

**Deliverable:** [D2 — Verified Payments](deliverables/d2.md) · **Evidence:** [evidence index](evidence/README.md)

_As of 26 December 2026. D2 is complete and evidenced._

## Summary

**D2 is done.** Paiflow now keeps a record of each protected swap payment it prepares, and sends a signed
transaction only if it matches that record. This works for Receive XLM → Swap → Pay USDC, through the app's
server routes and through the developer API.

- **A stored intent.** When a payment is prepared, Paiflow stores what it is for: the XLM amount, both tokens,
  the minimum USDC, the expiry, the time limit, the contracts and the recipient.
- **Checked before signing.** The prepared transaction is returned only if it encodes that intent in every field,
  and the deployed Pay contract pays the expected recipient.
- **Checked again before sending.** An altered amount, token, minimum, expiry, time limit or authorization is refused
  with a message that names the failed check. Anything else that is not the prepared transaction, or that Paiflow never
  prepared, is refused with the reason. None of these reaches Stellar RPC.
  The deployed contracts are then read again and the signed transaction is simulated, before it is sent once.
- **The developer API is protected by default.** A deployment that Paiflow recognises as supporting protected
  swaps no longer accepts a plain `deposit` there. Until now the API's deposit path stored no intent at all.
- **The app's trigger page still uses the plain `deposit`** until D3, when it starts to show the payer a quote. In D2 the
  app path is the two new server routes and their tests.
- **Nothing else changed path.** Non-swap deposits, older swap deployments, Swap → Split, and execution-v1 and conditional
  payments keep their existing paths.
- **Tests.** Every check in SOW §6.1 has a test with an altered or mismatched transaction, listed in the
  [check matrix](evidence/d2/08-check-matrix.md). The D2 run passed 1,108 tests with none failing.
- **Also, two payments on testnet.** Beyond what the SOW asks for D2, each path made one real protected payment on
  staging, signed by a script with new test wallets: [app routes](https://stellar.expert/explorer/testnet/tx/e3c0dab90d40e2cf6b8e9f56ec82d5e19a1edb60aad2e9dcf4b2d36c2e516ecc) and [developer API](https://stellar.expert/explorer/testnet/tx/e6ee15f00d8774c5e784f127372cc8704e61977bc69091a7bffb1e042805a2db). They were not
  made through the trigger page or Freighter, and are not counted in the usage metrics.

## Changelog

Generated at the week's close on 26 December (`pnpm instawards:changelog`) from the history prepared for the
public repository, which is published together with this page. The #1348 title is shortened. The merge that closed
this report (#1363) is not listed. Four other merges of 26 December are in [week 3](week-3.md#changelog).

Regrouped on 31 December 2026, when #1358, #1359 and #1360 were added; no deliverable claims changed.

### Deliverable 2: Verified Payments

The parts of #1348 that improve features from before D2 are unbilled; see
[Issues found and fixed](#issues-found-and-fixed).

| Date       | Change                                                                     | Issues | Commit                                                                                                  |
| ---------- | -------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------- |
| 2026-12-23 | docs(instawards): say what the trigger page does before D3                 | #1360  | [`26215d7`](https://github.com/artisam-paiflow/paiflow/commit/26215d71777fcbd71f51509d3416207b94a689dc) |
| 2026-12-23 | docs(instawards): state two D2 limits on the D2 page                       | #1355  | [`618d423`](https://github.com/artisam-paiflow/paiflow/commit/618d4238c69b2c4bab9eafab736209c3c5086f25) |
| 2026-12-23 | docs(instawards): clarify D2 scope and test steps                          | #1354  | [`5452fed`](https://github.com/artisam-paiflow/paiflow/commit/5452fedf8fbf397c8bc6b2d9b1f647b0320e2760) |
| 2026-12-23 | docs(instawards): D2 evidence and week 2 report                            | #1350  | [`b03255c`](https://github.com/artisam-paiflow/paiflow/commit/b03255c42fa100247ab06c5d658e25ba9b5ff255) |
| 2026-12-22 | fix(d2): small fixes to protected swaps                                    | #1348  | [`37931c1`](https://github.com/artisam-paiflow/paiflow/commit/37931c1addfe7a01329ea8f57511c0e1209bd65c) |
| 2026-12-22 | fix(d2): limit swap preparations per address and report an overdue backlog | #1345  | [`ee5b16b`](https://github.com/artisam-paiflow/paiflow/commit/ee5b16b9186a60308798a0258dd3130882a066e8) |
| 2026-12-22 | feat(d2): add public app routes for protected swap payments (#1334)        | #1334  | [`6c4021c`](https://github.com/artisam-paiflow/paiflow/commit/6c4021c528e75858b7cdd95c11e1f29a637d836c) |
| 2026-12-22 | fix(d2): close expired swap intents fast enough for public routes          | #1343  | [`c760f10`](https://github.com/artisam-paiflow/paiflow/commit/c760f10927bb563301f614155b2d0245b90b4ac9) |
| 2026-12-22 | feat(d2): protected swap by default on the v1 execute routes               | #1333  | [`b92f34f`](https://github.com/artisam-paiflow/paiflow/commit/b92f34fa5658b7acdd207126e7b423a0585cb0a8) |
| 2026-12-22 | feat(d2): protected swap transaction builder and verifier                  | #1332  | [`3ac508c`](https://github.com/artisam-paiflow/paiflow/commit/3ac508c28976b3866ac4193d69c7bcf37939cf72) |
| 2026-12-22 | feat(d2): swap intent schema and protected-swap recognition                | #1331  | [`127fd05`](https://github.com/artisam-paiflow/paiflow/commit/127fd05a72e97a3b4a7a8eadc68505730130c19a) |
| 2026-12-22 | docs(d2): design record for verified swap payments                         | #1330  | [`1cfcd8d`](https://github.com/artisam-paiflow/paiflow/commit/1cfcd8d11c83bd458bc1f90375e127f2a232ce78) |

### Maintenance and improvements

Work on Paiflow outside this week's deliverable. It is unbilled and isn't part of the D2 claim.

| Date       | Change                                                                            | Issues | Commit                                                                                                  |
| ---------- | --------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------- |
| 2026-12-23 | fix(payments): release a payment proven to have expired unsigned                  | #1359  | [`7bb343e`](https://github.com/artisam-paiflow/paiflow/commit/7bb343ef8d316dcade4e5d2443b0847c44256667) |
| 2026-12-23 | fix(wallet): open the chosen wallet app directly on phones                        | #1358  | [`9f64269`](https://github.com/artisam-paiflow/paiflow/commit/9f642690b621c652b2a0f39cda2098b3eb496246) |
| 2026-12-23 | docs(alpha-round-2): make the reward a flat ₱150 for every tester                 | #1353  | [`7fc893d`](https://github.com/artisam-paiflow/paiflow/commit/7fc893df7e1f7b7f1caa38b07519ddda5466175f) |
| 2026-12-23 | docs(alpha-round-2): raise the reward to ₱150 and add a ₱30 referral              | #1352  | [`c6097e7`](https://github.com/artisam-paiflow/paiflow/commit/c6097e779d59c5bf6bb2d02786fe35b2d4d2cdcd) |
| 2026-12-23 | chore(deps): fix es-toolkit and axios audit advisories                            | #1351  | [`e1a8e93`](https://github.com/artisam-paiflow/paiflow/commit/e1a8e93a77f4d3f918d225fca2df5a9d26cffbad) |
| 2026-12-22 | fix(deps): update parse5 to 8.1.1 for GHSA-wp8c-jm64-5g84                         | #1342  | [`3d57530`](https://github.com/artisam-paiflow/paiflow/commit/3d57530bc61c6f0ba668ece0208914b075d3eca1) |
| 2026-12-21 | docs(alpha-round-2): correct the Freighter testnet step; USDC issuer on one line  | #1336  | [`71bd44c`](https://github.com/artisam-paiflow/paiflow/commit/71bd44cc6fc2f56fff7d0bc6c640b4302e9bec78) |
| 2026-12-21 | docs(alpha-round-2): tick completed checklist steps and describe how testers join | #1327  | [`7fd8c3f`](https://github.com/artisam-paiflow/paiflow/commit/7fd8c3f18b1c15dc61588801c7d9d0cd81119b62) |

## Statement of Work progress

The week's planned work from SOW §5.1. The full table lives on the
[D2 page](deliverables/d2.md#traceability).

| SOW clause (§5.1 week 2)                                                                                                                                                                                                                     | Deliverable              | Status    | Evidence                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Define the swap intent and store it at preparation in the app and API paths.                                                                                                                                                                 | [D2](deliverables/d2.md) | Evidenced | [Design record](https://github.com/artisam-paiflow/paiflow/blob/develop/docs/design/2026-12-21-verified-swap-payments.md), [02](evidence/d2/02-api-path-tests.txt), [03](evidence/d2/03-app-path-tests.txt), [04](evidence/d2/04-intent-and-recognition-tests.txt) |
| Check that each prepared transaction encodes the intent (amount, tokens, minimum and expiry, time bounds, authorization entries; recipient against the deployed configuration).                                                              | [D2](deliverables/d2.md) | Evidenced | [01](evidence/d2/01-preparation-and-check-tests.txt), [04](evidence/d2/04-intent-and-recognition-tests.txt), [08](evidence/d2/08-check-matrix.md)                                                                                                                  |
| Bind swap submissions on the API deposit path to the stored intent, as app submissions already are, and reject protected-swap submissions with no matching intent. Non-swap deposit submissions and existing swap deployments are unchanged. | [D2](deliverables/d2.md) | Evidenced | [02](evidence/d2/02-api-path-tests.txt), [08](evidence/d2/08-check-matrix.md)                                                                                                                                                                                      |
| Return clear rejection errors.                                                                                                                                                                                                               | [D2](deliverables/d2.md) | Evidenced | [01](evidence/d2/01-preparation-and-check-tests.txt), [02](evidence/d2/02-api-path-tests.txt), [03](evidence/d2/03-app-path-tests.txt)                                                                                                                             |
| Write automated tests with altered and mismatched transactions for each new check.                                                                                                                                                           | [D2](deliverables/d2.md) | Evidenced | [08](evidence/d2/08-check-matrix.md), [07](evidence/d2/07-d2-tests.junit.xml)                                                                                                                                                                                      |

Status values: Not started · In progress · Done · **Evidenced** (done _and_ proven by a public
link).

Expected output (SOW §5.1): Validation working in both paths. Test results covering every new check.

## Evidence added

Test results and records added this week, all listed in the
[evidence index](evidence/README.md) and the [D2 evidence folder](evidence/d2/README.md).

| Item                                                                                                                                                                                                                                                                             | Type                            | Link                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Check matrix: each SOW §6.1 check and its tests on both paths                                                                                                                                                                                                                    | Index of test results           | [08](evidence/d2/08-check-matrix.md)                                                                                                                                                                                                                                                              |
| Preparation and checks; API path; app path; intent, storage and recognition; simulation and expiry; older test files that D2 extended                                                                                                                                            | Test results                    | [01](evidence/d2/01-preparation-and-check-tests.txt), [02](evidence/d2/02-api-path-tests.txt), [03](evidence/d2/03-app-path-tests.txt), [04](evidence/d2/04-intent-and-recognition-tests.txt), [05](evidence/d2/05-simulation-and-expiry-tests.txt), [06](evidence/d2/06-extended-test-files.txt) |
| The same run in JUnit format; the full test suite                                                                                                                                                                                                                                | Test results                    | [07](evidence/d2/07-d2-tests.junit.xml), [09](evidence/d2/09-full-suite.txt)                                                                                                                                                                                                                      |
| **Additional to SOW §6.1:** a protected payment through the public app routes on testnet. 10 XLM swapped, minimum 5.7304138 USDC signed, 5.7882967 USDC paid                                                                                                                     | Transaction, record, screenshot | [`e3c0dab9…516ecc`](https://stellar.expert/explorer/testnet/tx/e3c0dab90d40e2cf6b8e9f56ec82d5e19a1edb60aad2e9dcf4b2d36c2e516ecc), [10](evidence/d2/10-app-path-payment.txt), [12](evidence/d2/12-app-path-payment-explorer.png)                                                                   |
| **Additional to SOW §6.1:** a protected payment through the developer API on testnet, on a newly deployed flow. 10 XLM swapped, minimum 5.7291796 USDC signed, 5.7870501 USDC paid. Its network fee was 85.7169769 XLM, almost all of it for new ledger storage; 11 explains why | Transaction, record, screenshot | [`e6ee15f0…05a2db`](https://stellar.expert/explorer/testnet/tx/e6ee15f00d8774c5e784f127372cc8704e61977bc69091a7bffb1e042805a2db), [11](evidence/d2/11-api-path-payment.txt), [13](evidence/d2/13-api-path-payment-explorer.png)                                                                   |

## Metrics

The SOW §6.3 target D2 answers, also on the [handoff page](handoff.md#success-metrics). The usage metrics (runs
through the app and the API/SDK) start with D3 and D4; the two additional payments above are not counted in them.

| Metric                                                   | Target | Result | Evidence                                                                                                               |
| -------------------------------------------------------- | ------ | ------ | ---------------------------------------------------------------------------------------------------------------------- |
| Altered or mismatched swap transactions submitted to RPC | 0      | 0      | [08](evidence/d2/08-check-matrix.md), [02](evidence/d2/02-api-path-tests.txt), [03](evidence/d2/03-app-path-tests.txt) |

## Decisions

Owner decisions made during the week. Decisions 1–11 were confirmed on 21 December, before the design was written.
The [design record](https://github.com/artisam-paiflow/paiflow/blob/develop/docs/design/2026-12-21-verified-swap-payments.md#decisions) has all of them with their reasoning; these are the ones added since.

- **Pay must be the last step** (decision 12, 21 December). A payment is protected only when nothing follows Pay in the flow.
  Paiflow checks who Pay pays, but not what a later step would do with the money.
- **The trigger's build is read from the stored deploy transaction** (decision 13, 22 December). Older deployments are
  recognised without a new network call, so their payments do not depend on one.
- **No limit on open swap intents per payer** (decision 14, 22 December). Preparing a payment needs no signature, so a limit
  would let a stranger use it up in someone else's name.
- **Room for the network fee** (decision 15, 22 December). The prepared transaction declares a little more than its
  simulation asked for, because the check before sending needs slightly more. The network returns the unused part of the
  extra 5% fee. D2 does not cap the fee that RPC proposes.
- **Look a payment up before refusing it** (decision 16, 22 December). A payer can send the prepared transaction themselves.
  Paiflow checks the network once before it refuses that exact transaction, so nobody is told to pay twice.
- **A limit on preparing, and a backlog alert** (decision 17, 22 December). One IP address may make at most 30 requests to
  prepare a payment a minute through the app routes, over all flows. An error is logged if expired payments are left open for more than a day; someone has to
  watch the logs, because the app does not notify anyone.

## Issues found and fixed

- **A payment that declared exactly what its simulation asked for would have been refused**, because the simulation before
  sending asks for slightly more. Fixed in #1340 (decision 15).
- **Expired payments were closed too slowly for public routes.** Each run closed about 10; it now closes about 60, with
  the same proof from the ledger (#1343). The limit in decision 17 followed (#1345).
- **A retry could say "pending" for a payment the network never accepted.** On the new app routes it now says the
  result is unknown or that the payment was rejected (#1344).
- **Retrying a plain deposit that was already submitted was refused** on a deployment that now takes protected swaps
  only. It now returns that deposit's status (#1348).
- **Some errors were unclear.** Contract errors are explained in more cases, an amount too small to swap says so, and a
  malformed deployment id is "not found" instead of a server error (#1348).
- **A security advisory in the test tooling** (`parse5`) was fixed by an update (#1342). It never reached the running app.

The `parse5` update, and the parts of #1348 that improve features from before D2 (error messages on the plain `deposit`
path, in the swap quote and in the builder preview, and "not found" for a malformed deployment id on existing routes),
are unbilled and not claimed as D2 work.

## Next week

[Week 3](week-3.md): D3.
