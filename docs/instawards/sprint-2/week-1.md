# Week 1 — 17–19 December 2026

**Window:** 17–19 December 2026 · **Focus:** D1 — Guaranteed Minimum Payout

**Deliverable:** [D1 — Guaranteed Minimum Payout](deliverables/d1.md) · **Evidence:** [evidence index](evidence/README.md)

_In progress: D1 is complete and evidenced (18 December 2026). This report closes on 19 December
with the week's final changelog and metrics._

## Summary

**D1 is done.** A payer can now sign one call that carries the amount, the minimum USDC the
recipient's flow must receive from the swap, and a quote expiry, and the contracts enforce all
three on Stellar testnet. If the swap would deliver less than that minimum, the quote has expired
or the swap fails, the whole transaction is refused and no USDC is paid.

- **New contract versions.** The deposit trigger gained `execute_swap_v1`, the payer-signed entry
  point, which reuses execution-v1's signature, single-use nonce and ledger-expiry pattern. The
  swapper gained `execute_step_protected`, which passes the signed minimum to Soroswap and checks
  the delivered amount again itself.
- **Tests.** Swapper and trigger unit tests cover every rejection the SOW lists; end-to-end Rust
  tests run Receive XLM → Swap → Pay/Split with the real contracts, on both the source and the
  exact files uploaded to testnet, and show that no USDC moves after a rejected swap.
- **On testnet.** Both builds were uploaded and the staging template registry switched to them.
  The trigger and swapper builds they replaced were then registered again, so the old and new
  versions of each are registered; new deployments use the new ones (#1307). A Receive XLM →
  Swap → Pay USDC flow deployed through the existing factory runs the new builds, and a
  [protected payment](https://stellar.expert/explorer/testnet/tx/f3494fd952f25f46e3814d389766d61d39326a6c87b9155320ae8cece6279525)
  through it paid the recipient 5.8748414 USDC against a signed minimum of 5.8160929.
  The failure cases were run against the same flow: a payment sent after its quote expired was
  [refused on-chain](https://stellar.expert/explorer/testnet/tx/689657d8ec31addfa345805e220b95db9ccf8ea95b6d8566c47bf2ff38e58256)
  with only the fee charged; a payment whose signed minimum was above what the pool could return was
  [refused on-chain](https://stellar.expert/explorer/testnet/tx/aefa710828c5ea38a3de1485fb10da15b36d085432c79b1f5a835e31711ca7b2)
  by the Soroswap router; and a third party calling the swapper directly was
  [refused on-chain](https://stellar.expert/explorer/testnet/tx/dcec7b2521d19eac0f5453b3bfcbbefe11077bd357a629445b284a1e8c190c72)
  for lack of the trigger's authorization. On 19 December an approval already used in a
  [protected payment](https://stellar.expert/explorer/testnet/tx/e892d0257fa2be1578d3372b9682de2ab31a153978480113a443b063854f8326)
  was resubmitted in a new transaction and
  [refused on-chain](https://stellar.expert/explorer/testnet/tx/24781e7bbae7f285cfca2897ee1318c9576b7a28898621e49674dabfc4ffca02)
  as a replay, so the recipient was paid once. Each failure cost only its network fee.
- **Nothing existing changed.** Existing deployments keep their contracts. Regression runs on
  testnet show a Receive → Pay flow and an execution-v1 Pay flow still deploy and pay exactly.

## Changelog

Generated from the public repository (`pnpm instawards:changelog`) on 18 December; regenerated
when the week closes.

| Date       | Change                                                                                 | Issues | Commit                                                                                                  |
| ---------- | -------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------- |
| 2026-12-18 | feat: trust the D1 deposit trigger build; refuse a fixed-amount split after a swap     | #1280  | [`a2f6b0c`](https://github.com/artisam-paiflow/paiflow/commit/a2f6b0c055805db3460dba53fe46bb5cabae8a34) |
| 2026-12-18 | test(contracts): end-to-end protected swap with the real contracts and shipped bytes   | #1279  | [`b42574a`](https://github.com/artisam-paiflow/paiflow/commit/b42574aa451c343f00da993be2dc76174753b25d) |
| 2026-12-18 | feat(contracts): trigger payer-signed protected swap entry point with single-use nonce | #1278  | [`8837afd`](https://github.com/artisam-paiflow/paiflow/commit/8837afdf5f2939e5f919eeee52abaa2abf225be3) |
| 2026-12-18 | feat(contracts): swapper protected entry point with payer-approved minimum and expiry  | #1277  | [`1e2a42a`](https://github.com/artisam-paiflow/paiflow/commit/1e2a42a7f9c89aa8c8b1e38f973f28f8c2ca4801) |
| 2026-12-18 | feat(scripts): upload-only and two-row registry switch for the protected-swap rollout  | #1281  | [`028586b`](https://github.com/artisam-paiflow/paiflow/commit/028586b82a7ffb3ca9897e52cccdb77b259769c6) |
| 2026-12-18 | feat(contracts): build the standard deposit trigger without conditional-v2 code        | #1276  | [`4df37c2`](https://github.com/artisam-paiflow/paiflow/commit/4df37c2aae511f495c3d7da290f6bfe042b18a40) |
| 2026-12-18 | docs(design): protected swap entry point for Sprint 2 D1                               | #1275  | [`04bba5f`](https://github.com/artisam-paiflow/paiflow/commit/04bba5f61da1d991ebec5367261145417df43ea0) |
| 2026-12-17 | chore(scripts): --sprint flag for Instawards reporting scripts                         | #1270  | [`09ede02`](https://github.com/artisam-paiflow/paiflow/commit/09ede02ce83c6a7540bd8c50a6fa34c749e96ad7) |
| 2026-12-17 | docs(instawards): Sprint 2 documentation skeleton and verbatim SOW                     | #1271  | [`e4db499`](https://github.com/artisam-paiflow/paiflow/commit/e4db4997e47fc03ba5c6ddf20dc54da81b5afa1d) |
| 2026-12-17 | fix(analytics): always record terminal transaction outcomes (#1257)                    | #1272  | [`17558e5`](https://github.com/artisam-paiflow/paiflow/commit/17558e5a24328f724511a0b57329a9e3ec9b0fd6) |
| 2026-12-17 | test: make three heavy or coupled unit tests reliable under load (#1257)               | #1273  | [`a12daef`](https://github.com/artisam-paiflow/paiflow/commit/a12daefed21ac231fb692f7e9190fae15c549794) |
| 2026-12-17 | test: clone scratch databases from a migrated template (#1257 fix A)                   | #1274  | [`4bae78b`](https://github.com/artisam-paiflow/paiflow/commit/4bae78b864d121685baaf6200616eec38e47ef91) |
| 2026-12-17 | chore: remove resolved pending-question files for #1164 and #1165                      | #1269  | [`d7f6fd2`](https://github.com/artisam-paiflow/paiflow/commit/d7f6fd2eb87397e734aa150034e7af0a8a15367b) |
| 2026-12-17 | docs: state that Paiflow runs on testnet only                                          | #1268  | [`d12b6ff`](https://github.com/artisam-paiflow/paiflow/commit/d12b6ff4728edb3aba3c167e0ffa554d65f22087) |
| 2026-12-17 | chore(scripts): extend uploaded WASM to max TTL in contracts:upload                    | #1263  | [`a6f4a91`](https://github.com/artisam-paiflow/paiflow/commit/a6f4a913a604968966a1a69e19017f524d83dcc0) |
| 2026-12-17 | fix(deps): resolve December audit advisories via overrides                             | #1260  | [`8b93392`](https://github.com/artisam-paiflow/paiflow/commit/8b933929c41f748ca403969a053826d308708281) |

## Statement of Work progress

The week's planned work from SOW §5.1. The full table lives on the
[D1 page](deliverables/d1.md#traceability).

| SOW clause (§5.1 week 1)                                                                                                                                                                                                                                             | Deliverable              | Status    | Evidence                                                                                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | --------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Design the payer-signed swap entry point and swapper interface for the approved minimum and expiry, carried in the payer’s signed call and passed to the swapper through the parent-authorized call, reusing execution-v1’s authorization, nonce and expiry pattern. | [D1](deliverables/d1.md) | Evidenced | [Design record](https://github.com/artisam-paiflow/paiflow/blob/develop/docs/design/2026-12-17-protected-swap-entry-point.md) |
| Implement on-chain enforcement in the swapper, and apply the reused nonce replay protection to the new entry point.                                                                                                                                                  | [D1](deliverables/d1.md) | Evidenced | [01](evidence/d1/01-swapper-contract-tests.txt), [02](evidence/d1/02-trigger-contract-tests.txt)                              |
| Write contract tests: success, below minimum, expired quote, failed swap, replay, unauthorized caller.                                                                                                                                                               | [D1](deliverables/d1.md) | Evidenced | [01](evidence/d1/01-swapper-contract-tests.txt), [02](evidence/d1/02-trigger-contract-tests.txt)                              |
| Add end-to-end trigger → swapper → payer tests.                                                                                                                                                                                                                      | [D1](deliverables/d1.md) | Evidenced | [03](evidence/d1/03-end-to-end-contract-tests.txt)                                                                            |
| Deploy the new versions on testnet through the factory and template registry.                                                                                                                                                                                        | [D1](deliverables/d1.md) | Evidenced | [06](evidence/d1/06-testnet-uploads.json), [07](evidence/d1/07-registry-switch.txt), [08](evidence/d1/08-wallet-checks.json)  |
| Check XLM/USDC liquidity on testnet Soroswap.                                                                                                                                                                                                                        | [D1](deliverables/d1.md) | Evidenced | [05](evidence/d1/05-soroswap-liquidity.txt)                                                                                   |

Status values: Not started · In progress · Done · **Evidenced** (done _and_ proven by a public
link).

Expected output (SOW §5.1): New contract versions deployed on testnet (contract IDs and wasm hashes). Contract test results.

## Evidence added

Screenshots, transaction hashes and test results added this week, all listed in the
[evidence index](evidence/README.md) and the [D1 evidence folder](evidence/d1/README.md).

| Item                                                                                                                                                                                   | Type                  | Link                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Swapper, trigger and end-to-end contract tests; `mutate_v1` acceptance                                                                                                                 | Test results          | [01](evidence/d1/01-swapper-contract-tests.txt), [02](evidence/d1/02-trigger-contract-tests.txt), [03](evidence/d1/03-end-to-end-contract-tests.txt), [04](evidence/d1/04-mutation-acceptance.txt)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Soroswap XLM/USDC liquidity                                                                                                                                                            | Record                | [05](evidence/d1/05-soroswap-liquidity.txt)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| New trigger and swapper WASM uploads and lifetime extensions                                                                                                                           | Transactions          | [06](evidence/d1/06-testnet-uploads.json)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Staging template registry switch, then both builds registered (#1307)                                                                                                                  | Record                | [07](evidence/d1/07-registry-switch.txt)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Wallet-signed checks: protected swap flow deploy and three more runs                                                                                                                   | Transactions          | [08](evidence/d1/08-wallet-checks.json)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Protected payment, with its contract events                                                                                                                                            | Transaction           | [`f3494fd9…279525`](https://stellar.expert/explorer/testnet/tx/f3494fd952f25f46e3814d389766d61d39326a6c87b9155320ae8cece6279525), [09](evidence/d1/09-protected-payment.txt)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Deploy review, Freighter signing screen, deployment and regression results                                                                                                             | Screenshots           | [10](evidence/d1/10-swap-deploy-review.png)–[15](evidence/d1/15-regression-execution-v1-result.png)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Failure cases on testnet, each refused on-chain with only the fee charged: expired quote, below-minimum output, unauthorized caller (simulated first in 17 and 18)                     | Transactions, records | [`689657d8…e58256`](https://stellar.expert/explorer/testnet/tx/689657d8ec31addfa345805e220b95db9ccf8ea95b6d8566c47bf2ff38e58256), [`aefa7108…1ca7b2`](https://stellar.expert/explorer/testnet/tx/aefa710828c5ea38a3de1485fb10da15b36d085432c79b1f5a835e31711ca7b2), [`dcec7b25…8c190c72`](https://stellar.expert/explorer/testnet/tx/dcec7b2521d19eac0f5453b3bfcbbefe11077bd357a629445b284a1e8c190c72), [16](evidence/d1/16-expired-quote-failure.txt), [23](evidence/d1/23-below-minimum-failure.txt), [24](evidence/d1/24-unauthorized-caller-failure.txt), [17](evidence/d1/17-below-minimum-simulation.txt), [18](evidence/d1/18-unauthorized-caller-simulation.txt)             |
| Replayed approval on testnet (19 December): a fresh approval used once, then resubmitted in a new transaction and refused on-chain (`Error(Contract, #108)`) with only the fee charged | Transactions, records | [`e892d025…4f8326`](https://stellar.expert/explorer/testnet/tx/e892d0257fa2be1578d3372b9682de2ab31a153978480113a443b063854f8326), [`24781e7b…ffca02`](https://stellar.expert/explorer/testnet/tx/24781e7bbae7f285cfca2897ee1318c9576b7a28898621e49674dabfc4ffca02), [27](evidence/d1/27-replayed-approval-first-payment.txt), [28](evidence/d1/28-replayed-approval-failure.txt)                                                                                                                                                                                                                                                                                                     |
| stellar.expert copies: protected payment and its swap, the four failures and the replayed approval's first use, trigger and swapper contract pages                                     | Screenshots           | [19](evidence/d1/19-protected-payment-explorer.png), [19b](evidence/d1/19b-protected-payment-swap-trace-explorer.png), [20](evidence/d1/20-expired-quote-failure-explorer.png), [21](evidence/d1/21-trigger-contract-explorer.png), [22](evidence/d1/22-swapper-contract-explorer.png), [25](evidence/d1/25-below-minimum-failure-explorer.png), [25b](evidence/d1/25b-below-minimum-failure-error-explorer.png), [26](evidence/d1/26-unauthorized-caller-failure-explorer.png), [29](evidence/d1/29-replayed-approval-first-payment-explorer.png), [30](evidence/d1/30-replayed-approval-failure-explorer.png), [30b](evidence/d1/30b-replayed-approval-failure-error-explorer.png) |

## Metrics

The SOW §6.3 targets D1 answers, also on the [handoff page](handoff.md#success-metrics). The
usage metrics (runs through the app and the API/SDK) start with D3 and D4.

| Metric                                               | Target | Result | Evidence                                                                                                                                                                                                                  |
| ---------------------------------------------------- | ------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New trigger and swapper versions deployed on testnet | Yes    | Yes    | [06](evidence/d1/06-testnet-uploads.json), [08](evidence/d1/08-wallet-checks.json)                                                                                                                                        |
| Swaps executed below the payer-approved minimum      | 0      | 0      | [01](evidence/d1/01-swapper-contract-tests.txt), [03](evidence/d1/03-end-to-end-contract-tests.txt), [23](evidence/d1/23-below-minimum-failure.txt) (refused on testnet)                                                  |
| Expired quotes executed on-chain                     | 0      | 0      | [01](evidence/d1/01-swapper-contract-tests.txt), [02](evidence/d1/02-trigger-contract-tests.txt), [03](evidence/d1/03-end-to-end-contract-tests.txt), [16](evidence/d1/16-expired-quote-failure.txt) (refused on testnet) |
| USDC payments made after a rejected or failed swap   | 0      | 0      | [03](evidence/d1/03-end-to-end-contract-tests.txt), [23](evidence/d1/23-below-minimum-failure.txt) (testnet: router refused, nothing paid)                                                                                |

## Decisions

Owner decisions made while designing D1. The [design record](https://github.com/artisam-paiflow/paiflow/blob/develop/docs/design/2026-12-17-protected-swap-entry-point.md)
has the reasoning.

- **The registry rows are switched, not added** (17 December). The template registry holds one row
  per contract kind; the new builds replace the deposit trigger and swapper rows, and existing
  deployments keep their code. [Superseded by #1307, 18 December 2026: the owner chose to keep
  both builds registered. The new deposit trigger and swapper builds are the active ones, which
  new deployments and new flow-template publications use; the builds they replaced, trigger
  `2bd7fd8d…` and swapper `b26ca591…`, are kept as retained builds, as the SOW's "registered
  alongside the existing ones" asks. A retained build is used only by flow-template versions
  that were published with it; everything else uses the active builds. Existing deployments still
  keep their code.]
- **The payer also signs the output token** (18 December), so the wallet shows which token the
  minimum is in, and D2 can check the token identifiers in the prepared transaction.
- **The signed minimum is the swap output delivered to the next step** (18 December). With a
  full-amount Pay, the SOW's workflow, that is exactly the recipient's minimum.
- **Fixed-amount Split is not offered after a swap** (18 December): it pays only once its total is
  reached, so it can't guarantee a minimum per payment. Percentage Split is covered.
- **Stale flow-template versions are left as they are** (18 December). Three test templates
  published in November pin the old trigger, so no new flow can be created from them until they
  are republished; flows already deployed from them keep working, and none has been created
  since November. Details: [record](evidence/d1/07-registry-switch.txt). [Superseded by #1307,
  18 December 2026: since the old trigger was registered again, the three versions that pin it
  can be used to create new flows again without being republished. Record:
  [07](evidence/d1/07-registry-switch.txt), section "Both builds registered (#1307)".]
- **Sprint schedule** (18 December). Week 1 runs Thursday 17 to Saturday 19 December; weeks 2–4
  run Monday to Saturday (21–26 December, 28 December – 2 January, 4–9 January), so the sprint
  ends on 9 January 2027. The SOW sets week numbers and a limit of 30 days or less, not dates. Work
  merged on a Sunday is reported in the following week, whose changelog starts on that Sunday.
- **Error codes** (18 December): the trigger reuses execution-v1's codes for the same conditions;
  the swapper adds one, `Expired`.

## Issues found and fixed

- **The registered swapper was `b26ca591`, not `e9482ff0`.** Earlier documents named Sprint 1's
  build; the staging row held a later build of the same source. Compatibility was checked before
  the switch and the build, design and guide documents corrected
  ([record](evidence/d1/07-registry-switch.txt)).
- **A maximum lifetime extension of the 41 KB trigger exceeds one transaction's fee limit.** It
  was extended in two steps; the upload tooling follow-up is #1292.
- **The swapper had to read its balance before pre-authorizing the router call**, because that
  authorization covers only the next call. Fixed in #1277 and noted in the design record.

## Next week

[Week 2](week-2.md): D2.
