# Paiflow — Instawards Sprint 2

Weekly milestone reports for the second Stellar Development Foundation Instawards sprint
(Philippines chapter). Sprint 2 protects one workflow, **Receive XLM → Swap → Pay USDC**: the payer
approves a quote before signing, the approved minimum and expiry are enforced on-chain, and Paiflow
checks each signed transaction against the approved payment before it reaches Stellar. Each week
records what shipped, links every Statement of Work item to the change and the evidence that prove
it, and updates the success metrics.

|          |                                                                                                                                |
| -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Project  | Paiflow — a visual, non-custodial payment-flow builder on Stellar / Soroban                                                    |
| Builder  | Mychal Andres B. Pejana                                                                                                        |
| Chapter  | Philippines — Chapter Lead Nelson Lumbres                                                                                      |
| Sprint   | 17 December 2026 – 15 January 2027 (30 calendar days)                                                                          |
| Live app | [beta.app.paiflow.xyz](https://beta.app.paiflow.xyz), which [paiflow.xyz](https://paiflow.xyz) points to — Stellar **testnet** |
| Source   | [github.com/artisam-paiflow/paiflow](https://github.com/artisam-paiflow/paiflow)                                               |
| Network  | Testnet only. Mainnet is out of scope for this Instaward.                                                                      |

Sprint 1 (Phase 1) has its own book: [Paiflow — Instawards Phase 1](https://paiflow.gitbook.io/paiflow-docs).

## How to read this book

**Start with the current week.** Each weekly report opens with a plain-English summary, then
gives the changelog, the Statement of Work items that moved, the evidence added, and the
metrics.

**To check one deliverable end to end**, open its page under _Deliverables_. Each has a
traceability table with one row per SOW clause: the clause, the change that implemented it,
and the evidence that proves it.

**To verify anything yourself**, every commit link opens on GitHub and every transaction link
opens on [stellar.expert](https://stellar.expert/explorer/testnet). No account is needed for
either. The [evidence index](evidence/README.md) is the single list of every contract
address, WASM hash and transaction hash produced during the sprint.

## The deliverables

|                          | Deliverable                                                                                  | Issue | Week | Status      |
| ------------------------ | -------------------------------------------------------------------------------------------- | ----- | ---- | ----------- |
| [D1](deliverables/d1.md) | Guaranteed Minimum Payout: the payer-approved minimum and quote expiry enforced on-chain     | #1264 | 1    | Evidenced   |
| [D2](deliverables/d2.md) | Verified Payments: prepared and signed swap transactions checked against the approved intent | #1265 | 2    | Not started |
| [D3](deliverables/d3.md) | Quote-Bound Transactions: quote approval at payment time, expiry and re-quote                | #1266 | 3    | Not started |
| [D4](deliverables/d4.md) | API & SDK Support for Protected Swaps: API, OpenAPI, SDK, example, five testnet runs         | #1267 | 4    | Not started |

**The [evidence handoff](handoff.md) is the page to start from to check the whole sprint**: one
section per row of the Statement of Work's checklist (§6.2), each with a link to every evidence
item that §6.1 promises.

The [Statement of Work](sow.md) is reproduced here verbatim as
submitted on 20 November 2026. It is never edited — where the engineering work turns out to need
something the SOW did not describe, that is recorded in the weekly report, not by changing
the SOW.

## A note on issue numbers

Issue and pull-request numbers (`#1264`, `#1265`) appear throughout as plain text. They refer to
the private development repository and are included so the builder can trace any line back to
its ticket. Everything a reviewer needs to verify is linked publicly: commits, the live app,
and on-chain transactions.
