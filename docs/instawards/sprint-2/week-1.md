# Week 1 — 17–19 December 2026

**Window:** 17–19 December 2026 · **Focus:** D1 — Guaranteed Minimum Payout

**Deliverable:** [D1 — Guaranteed Minimum Payout](deliverables/d1.md) · **Evidence:** [evidence index](evidence/README.md)

_Closed on 19 December 2026. D1 is complete and evidenced. The usage metrics (runs through the app
and the API/SDK) start with D3 and D4, so this week has no usage figures to report._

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

Generated from the public repository (`pnpm instawards:changelog`); regenerated at the week's
close on 19 December. The #1319 title gives the public commit ID of the staging release.

Regrouped on 31 December 2026; no deliverable claims changed.

### Deliverable 1: Guaranteed Minimum Payout

| Date       | Change                                                                                                 | Issues | Commit                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------ | ------ | ------------------------------------------------------------------------------------------------------- |
| 2026-12-19 | docs(instawards): note per-recipient minimum reading in D1 (#1266)                                     | #1322  | [`ce000d7`](https://github.com/artisam-paiflow/paiflow/commit/ce000d7a9bb78da28ef50b82b12c850ce7f17814) |
| 2026-12-19 | docs(instawards): D1 replayed approval refused on testnet (SOW §3.9)                                   | #1321  | [`7de1c88`](https://github.com/artisam-paiflow/paiflow/commit/7de1c880d148871236ee2a4fcccfbb08f7df6c3b) |
| 2026-12-19 | docs(instawards): add public IDs for #1309 and staging release 9be96164                                | #1319  | [`407f9b0`](https://github.com/artisam-paiflow/paiflow/commit/407f9b01a5b3372a4943b2bb5ab302afd2194e3a) |
| 2026-12-19 | docs(instawards): week 1 report notes both builds registered (#1307)                                   | #1317  | [`709ed5a`](https://github.com/artisam-paiflow/paiflow/commit/709ed5a59ad4a2aa3e016bb99ad02f0528f3a7c7) |
| 2026-12-19 | docs(instawards): D1 registry keeps both builds registered (#1307)                                     | #1307  | [`bdc4918`](https://github.com/artisam-paiflow/paiflow/commit/bdc4918b15fc0a493ba9b65f736353a999609d36) |
| 2026-12-19 | docs(instawards): public commit IDs next to private ones in D1 evidence                                | #1315  | [`a6980fe`](https://github.com/artisam-paiflow/paiflow/commit/a6980fe5055be48baf207e02aa382045cac6b2df) |
| 2026-12-18 | docs(instawards): D1 failure cases on testnet and public build commit                                  | #1311  | [`93ccb2f`](https://github.com/artisam-paiflow/paiflow/commit/93ccb2fe6e2ffd81af778e6f5359f7958df0e2b6) |
| 2026-12-18 | feat(registry): keep the replaced trigger and swapper builds registered alongside the new ones (#1307) | #1309  | [`2f01c67`](https://github.com/artisam-paiflow/paiflow/commit/2f01c6752b0ef524e4eac81531f2cb98b837d90b) |
| 2026-12-18 | docs(instawards): record the staging flow-template check (#1282)                                       | #1297  | [`069a94e`](https://github.com/artisam-paiflow/paiflow/commit/069a94ed9739c6fcf393aa6fafde201739f3304b) |
| 2026-12-18 | docs(instawards): D1 testnet rollout evidence and reports (#1282)                                      | #1294  | [`bb97862`](https://github.com/artisam-paiflow/paiflow/commit/bb9786255611782f57eaf4defe645c73ef5f48c1) |
| 2026-12-18 | feat: trust the D1 deposit trigger build; refuse a fixed-amount split after a swap                     | #1280  | [`a2f6b0c`](https://github.com/artisam-paiflow/paiflow/commit/a2f6b0c055805db3460dba53fe46bb5cabae8a34) |
| 2026-12-18 | test(contracts): end-to-end protected swap with the real contracts and shipped bytes                   | #1279  | [`b42574a`](https://github.com/artisam-paiflow/paiflow/commit/b42574aa451c343f00da993be2dc76174753b25d) |
| 2026-12-18 | feat(contracts): trigger payer-signed protected swap entry point with single-use nonce                 | #1278  | [`8837afd`](https://github.com/artisam-paiflow/paiflow/commit/8837afdf5f2939e5f919eeee52abaa2abf225be3) |
| 2026-12-18 | feat(contracts): swapper protected entry point with payer-approved minimum and expiry                  | #1277  | [`1e2a42a`](https://github.com/artisam-paiflow/paiflow/commit/1e2a42a7f9c89aa8c8b1e38f973f28f8c2ca4801) |
| 2026-12-18 | feat(scripts): upload-only and two-row registry switch for the protected-swap rollout                  | #1281  | [`028586b`](https://github.com/artisam-paiflow/paiflow/commit/028586b82a7ffb3ca9897e52cccdb77b259769c6) |
| 2026-12-18 | feat(contracts): build the standard deposit trigger without conditional-v2 code                        | #1276  | [`4df37c2`](https://github.com/artisam-paiflow/paiflow/commit/4df37c2aae511f495c3d7da290f6bfe042b18a40) |
| 2026-12-18 | docs(design): protected swap entry point for Sprint 2 D1                                               | #1275  | [`04bba5f`](https://github.com/artisam-paiflow/paiflow/commit/04bba5f61da1d991ebec5367261145417df43ea0) |

### Maintenance and improvements

Work on Paiflow outside this week's deliverable. It is unbilled and isn't part of the D1 claim.

| Date       | Change                                                                             | Issues | Commit                                                                                                  |
| ---------- | ---------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------- |
| 2026-12-19 | chore: keep .codex/pending-questions notes local-only                              | #1318  | [`7d75795`](https://github.com/artisam-paiflow/paiflow/commit/7d75795325834422c348437ea8bf5671963c9e41) |
| 2026-12-18 | docs: alpha testing round 2 guide, scenario cards and survey                       | #1290  | [`585f89d`](https://github.com/artisam-paiflow/paiflow/commit/585f89dc18d89b737f96f4d8d4f6ae08d6429f33) |
| 2026-12-18 | One Google pick for new accounts (#1293)                                           | #1313  | [`243e3e0`](https://github.com/artisam-paiflow/paiflow/commit/243e3e0195fd99dd92e85d80f845d90ef16fac57) |
| 2026-12-18 | feat(ui): FEATURE_PRIVATE_TEMPLATES_UI_ENABLED switch for the private templates UI | #1308  | [`1f5dffd`](https://github.com/artisam-paiflow/paiflow/commit/1f5dffda1eea16cab3478d943470b9237765b4e7) |
| 2026-12-18 | docs(instawards): new Sprint 2 week windows                                        | #1305  | [`3c8dcad`](https://github.com/artisam-paiflow/paiflow/commit/3c8dcad7947d3a85bded4cfddde874ac40714d5b) |
| 2026-12-18 | feat(auth): one Continue with Google on Create account (#1293)                     | #1304  | [`c977b7d`](https://github.com/artisam-paiflow/paiflow/commit/c977b7df6b90d73f1ce91c8d80d34e3a20d20a2e) |
| 2026-12-18 | docs(gitbook): publish the Sprint 2 variant                                        | #1302  | [`9fafda6`](https://github.com/artisam-paiflow/paiflow/commit/9fafda606fc6edee7e06bc5a5a92fb1e048cfc6f) |
| 2026-12-18 | docs(gitbook): add the Sprint 2 site variant (draft)                               | #1302  | [`5143e75`](https://github.com/artisam-paiflow/paiflow/commit/5143e752a1de0c6aa2f714f5baf1fc2532d12008) |
| 2026-12-18 | docs(instawards): give Sprint 2 its own GitBook space                              | #1301  | [`4564b26`](https://github.com/artisam-paiflow/paiflow/commit/4564b26525c3b091b0d16dfd1d733dc27a17ac81) |
| 2026-12-18 | feat(auth): require Terms acceptance at Google sign-up (#1293, part 2)             | #1296  | [`85d904d`](https://github.com/artisam-paiflow/paiflow/commit/85d904d30fa0b216c35ac303e5a2b3522d5e3492) |
| 2026-12-18 | feat(auth): switchable access code for Google sign-up (#1293, part 1)              | #1295  | [`0245ff4`](https://github.com/artisam-paiflow/paiflow/commit/0245ff44857cd5a5c029c8122cf64d951ddb673a) |
| 2026-12-17 | chore(scripts): --sprint flag for Instawards reporting scripts                     | #1270  | [`09ede02`](https://github.com/artisam-paiflow/paiflow/commit/09ede02ce83c6a7540bd8c50a6fa34c749e96ad7) |
| 2026-12-17 | docs(instawards): Sprint 2 documentation skeleton and verbatim SOW                 | #1271  | [`e4db499`](https://github.com/artisam-paiflow/paiflow/commit/e4db4997e47fc03ba5c6ddf20dc54da81b5afa1d) |
| 2026-12-17 | fix(analytics): always record terminal transaction outcomes (#1257)                | #1272  | [`17558e5`](https://github.com/artisam-paiflow/paiflow/commit/17558e5a24328f724511a0b57329a9e3ec9b0fd6) |
| 2026-12-17 | test: make three heavy or coupled unit tests reliable under load (#1257)           | #1273  | [`a12daef`](https://github.com/artisam-paiflow/paiflow/commit/a12daefed21ac231fb692f7e9190fae15c549794) |
| 2026-12-17 | test: clone scratch databases from a migrated template (#1257 fix A)               | #1274  | [`4bae78b`](https://github.com/artisam-paiflow/paiflow/commit/4bae78b864d121685baaf6200616eec38e47ef91) |
| 2026-12-17 | chore: remove resolved pending-question files for #1164 and #1165                  | #1269  | [`d7f6fd2`](https://github.com/artisam-paiflow/paiflow/commit/d7f6fd2eb87397e734aa150034e7af0a8a15367b) |
| 2026-12-17 | docs: state that Paiflow runs on testnet only                                      | #1268  | [`d12b6ff`](https://github.com/artisam-paiflow/paiflow/commit/d12b6ff4728edb3aba3c167e0ffa554d65f22087) |
| 2026-12-17 | chore(scripts): extend uploaded WASM to max TTL in contracts:upload                | #1263  | [`a6f4a91`](https://github.com/artisam-paiflow/paiflow/commit/a6f4a913a604968966a1a69e19017f524d83dcc0) |
| 2026-12-17 | fix(deps): resolve December audit advisories via overrides                         | #1260  | [`8b93392`](https://github.com/artisam-paiflow/paiflow/commit/8b933929c41f748ca403969a053826d308708281) |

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

Owner decisions made during the week. The [design record](https://github.com/artisam-paiflow/paiflow/blob/develop/docs/design/2026-12-17-protected-swap-entry-point.md)
has the reasoning for the D1 design decisions.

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
- **The D1 page's readings of the SOW stand as written** (19 December), after a review of D1
  against the SOW: the new swapper function is reached only through the existing
  parent-authorized call, `execute_v1` is unchanged and conditional flows keep their own
  `execute_v2` builds, and the signed minimum is the swap output. See
  [How the SOW wording is read](deliverables/d1.md#how-the-sow-wording-is-read).
- **The replayed approval is also shown on testnet** (19 December). The contract tests already
  covered it; it is now the fourth failure case run on testnet (records
  [27](evidence/d1/27-replayed-approval-first-payment.txt) and
  [28](evidence/d1/28-replayed-approval-failure.txt)).
- **Deliverable 3's signing preview will show each recipient's own minimum** (19 December;
  #1266), not only the swap's, so a percentage Pay or Split, or a fixed-amount Pay, after a swap
  shows what each recipient is guaranteed.
- **No usage-metrics snapshot this week** (19 December). The staging metrics count runs through
  the app and the API/SDK, which start with D3 and D4; the first snapshot is taken then.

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
