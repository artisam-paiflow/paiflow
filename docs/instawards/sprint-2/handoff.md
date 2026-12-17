# Evidence handoff

For the Ambassador Chapter Lead, Philippines chapter. This page is the evidence package for
Paiflow's Instawards Sprint 2 (17 December 2026 – 15 January 2027). It follows the
checklist in section 6.2 of the [Statement of Work](../../instawards-sprint-2-sow.md): one section
per deliverable, each listing the evidence that section 6.1 promises, with a link to each item.

**Everything below will open without an account.** Transactions open on
[stellar.expert](https://stellar.expert/explorer/testnet), code on the
[public repository](https://github.com/artisam-paiflow/paiflow), and the app itself at
[beta.app.paiflow.xyz](https://beta.app.paiflow.xyz), which [paiflow.xyz](https://paiflow.xyz)
points to. All of it runs on Stellar **testnet**; mainnet is out of scope for this Instaward.

**Status: the sprint started on 17 December 2026; no evidence has been recorded yet.** Every
evidence slot below is pending and is filled in as each deliverable closes.

| SOW §6.2 row  | What it is                                                                                   | Status      | Detail page              |
| ------------- | -------------------------------------------------------------------------------------------- | ----------- | ------------------------ |
| Deliverable 1 | Guaranteed Minimum Payout: the payer-approved minimum and quote expiry enforced on-chain     | Not started | [D1](deliverables/d1.md) |
| Deliverable 2 | Verified Payments: prepared and signed swap transactions checked against the approved intent | Not started | [D2](deliverables/d2.md) |
| Deliverable 3 | Quote-Bound Transactions: quote approval at payment time, expiry and re-quote                | Not started | [D3](deliverables/d3.md) |
| Deliverable 4 | API & SDK Support for Protected Swaps: API, OpenAPI, SDK release, example, five testnet runs | Not started | [D4](deliverables/d4.md) |

Each deliverable page has a traceability table: every clause of the SOW, the change that
implements it, and the evidence that proves it. The rest of this page is the short version.

## Deliverable 1 — Guaranteed Minimum Payout

SOW §6.1: "Repository links or PRs; contract test results; testnet contract IDs and wasm hashes".

| Evidence                             | Link    | What to look for                                                                                                                                                                                 |
| ------------------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Repository links or PRs              | Pending | The new trigger and swapper contract source                                                                                                                                                      |
| Contract test results                | Pending | A successful swap meeting the approved minimum; rejection of below-minimum output, expired quotes, failed swaps, replayed approvals and unauthorized callers; no USDC paid after a rejected swap |
| Testnet contract IDs and wasm hashes | Pending | The new trigger and swapper on stellar.expert                                                                                                                                                    |

## Deliverable 2 — Verified Payments

SOW §6.1: "Repository links or PRs; automated test results".

| Evidence                | Link    | What to look for                                                                                                                                                                                                          |
| ----------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository links or PRs | Pending | Swap intent storage, prepared-transaction validation and intent binding for swap submissions on the API path                                                                                                              |
| Automated test results  | Pending | Valid transactions accepted and altered ones rejected for each check: amount, tokens, minimum and expiry, time bounds, authorization entries and recipient; API protected-swap submissions with no stored intent rejected |

## Deliverable 3 — Quote-Bound Transactions

SOW §6.1: "Repository links or PRs; screenshots; UI and integration test results; testnet
transaction hashes".

| Evidence                        | Link    | What to look for                                                                                                               |
| ------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Repository links or PRs         | Pending | Quote approval at payment time, the extended preview, expiry and re-quote handling                                             |
| Screenshots                     | Pending | The preview in each state: fresh quote, expiring (countdown near zero), expired with signing blocked, and re-quoted            |
| UI and integration test results | Pending | An expired quote can't be signed; a price change is highlighted on re-quote; the previewed values match the signed transaction |
| Testnet transaction hashes      | Pending | At least two runs through the app, each with its own hash                                                                      |

## Deliverable 4 — API & SDK Support for Protected Swaps

SOW §6.1: "Repository links or PRs; updated OpenAPI spec and docs; runnable example; SDK release
link; five testnet transaction hashes; demo recording".

| Evidence                        | Link    | What to look for                                                                                                       |
| ------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------- |
| Repository links or PRs         | Pending | API and SDK changes, with test results for the approved-limit parameters, binding quote response and validation errors |
| Updated OpenAPI spec and docs   | Pending | The quote response with estimate, approved minimum and expiry; preparation that accepts them; structured errors        |
| Runnable example                | Pending | A JS/TS example: quote, preparation, signing, validated submission, polling and result retrieval                       |
| SDK release link                | Pending | The npm release of the updated `@paiflow/sdk`                                                                          |
| Five testnet transaction hashes | Pending | Five successful runs through the API/SDK, each showing the swap result and recipient payment                           |
| Demo recording                  | Pending | The full flow on screen, including an expired-quote rejection                                                          |

## Success metrics

The targets from SOW §6.3. Several are 0 because they count failures the safeguards prevent; each
is checked by an automated test that deliberately attempts the failure.

| Metric                                                              | Target                                         | Result  | Evidence |
| ------------------------------------------------------------------- | ---------------------------------------------- | ------- | -------- |
| New trigger and swapper versions deployed on testnet                | Yes (contract IDs and wasm hashes)             | Pending | Pending  |
| Swaps executed below the payer-approved minimum                     | 0 (contract tests)                             | Pending | Pending  |
| Expired quotes executed on-chain                                    | 0 (contract tests)                             | Pending | Pending  |
| USDC payments made after a rejected or failed swap                  | 0 (end-to-end contract test)                   | Pending | Pending  |
| Altered or mismatched swap transactions submitted to RPC            | 0 (one test per new check, app and API)        | Pending | Pending  |
| Expired quotes signable in the app                                  | 0 (UI test)                                    | Pending | Pending  |
| Previewed values match the signed transaction                       | 100% (integration test)                        | Pending | Pending  |
| API/SDK support for approved minimum, expiry and validation errors  | Released (SDK version on npm, OpenAPI updated) | Pending | Pending  |
| Successful testnet runs through the API/SDK, each with its own hash | ≥ 5                                            | Pending | Pending  |
| End-to-end demo with a rejected case                                | 1 recording                                    | Pending | Pending  |

## Where everything is

- [Statement of Work](../../instawards-sprint-2-sow.md), verbatim.
- Weekly reports: [week 1](week-1.md) · [week 2](week-2.md) · [week 3](week-3.md) ·
  [week 4](week-4.md).
- Deliverables: [D1](deliverables/d1.md) · [D2](deliverables/d2.md) · [D3](deliverables/d3.md) ·
  [D4](deliverables/d4.md).
- [Evidence index](evidence/README.md): every contract, WASM hash, transaction, screenshot and
  test record.
