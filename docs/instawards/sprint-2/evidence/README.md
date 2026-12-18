# Evidence index

Every artefact produced during Sprint 2, in one place. Transaction links open on
[stellar.expert](https://stellar.expert/explorer/testnet) and need no account.

**Status, 18 December 2026: D1's evidence is recorded, apart from stellar.expert screenshots of the two newest failure transactions (to be added as `d1/25` and `d1/26`); D2 to D4 have none yet.** Rows are added
as each deliverable produces its evidence. Files for deliverable
N go in `d<N>/` beside this page, numbered in the order they are captured (`01-…`, `02-…`), with a
`README.md` per deliverable.

**Testnet history is periodically reset.** Where a transaction has been captured, the raw
response is saved alongside it in this directory so the record survives even if the explorer
link stops resolving.

## Contracts

| Item                          | Value                                                                                                                                                                                                                                                                                                               | Deliverable |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| New deposit trigger WASM hash | `9404daa6…ec98cf`, shown on the [deployed trigger's contract page](https://stellar.expert/explorer/testnet/contract/CDR232DGLPHIGOH4MQNQZHKZZSYTGSIBAKXY627OLPBEEA56ENAS37W6) — 41,765 bytes, on testnet, built from public commit [`b42574aa`](https://github.com/artisam-paiflow/paiflow/tree/b42574aa/contracts) | D1          |
| New swapper WASM hash         | `0d39bd89…4be78e`, shown on the [deployed swapper's contract page](https://stellar.expert/explorer/testnet/contract/CC6IJ3GNN7GP757K76KZROXMKU2ITVC3CEUTLTEQJQEF36TY7GF3JRCS) — 28,443 bytes, on testnet, same commit                                                                                               | D1          |
| New deposit trigger, deployed | [`CDR232…37W6`](https://stellar.expert/explorer/testnet/contract/CDR232DGLPHIGOH4MQNQZHKZZSYTGSIBAKXY627OLPBEEA56ENAS37W6) — runs `9404daa6`; the trigger of a Receive XLM → Swap → Pay USDC flow                                                                                                                   | D1          |
| New swapper, deployed         | [`CC6IJ3…JRCS`](https://stellar.expert/explorer/testnet/contract/CC6IJ3GNN7GP757K76KZROXMKU2ITVC3CEUTLTEQJQEF36TY7GF3JRCS) — runs `0d39bd89`; same flow                                                                                                                                                             | D1          |
| Factory (unchanged)           | [`CBFZTE…ZJNK`](https://stellar.expert/explorer/testnet/contract/CBFZTEZZN2M7PV3LHM5TSHO6K45RDKT4ICX2YUNWRX6RXWVIOJ3KZJNK) — the existing testnet factory; it deployed every flow below                                                                                                                             | D1          |

## Transactions

| Date        | What it proves                                                                                                                                                                                       | Deliverable | Transaction                                                                                                                        |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 18 Dec 2026 | New deposit trigger uploaded                                                                                                                                                                         | D1          | [`af3eef9e…e79d9d`](https://stellar.expert/explorer/testnet/tx/af3eef9e1cb2000226f12f3e4e6d7fe793be320cb2d6f09956f450162ae79d9d)   |
| 18 Dec 2026 | New swapper uploaded                                                                                                                                                                                 | D1          | [`923f7de6…8d179b`](https://stellar.expert/explorer/testnet/tx/923f7de6be06a18dda55fac4096c5a4cfbdab3ef522065630c877a3d3a8d179b)   |
| 18 Dec 2026 | Receive XLM → Swap → Pay USDC flow deployed with the new trigger and swapper                                                                                                                         | D1          | [`11f53b68…402a39`](https://stellar.expert/explorer/testnet/tx/11f53b6890763b474f331937542aea895a0873d44f06c8f1da23859974402a39)   |
| 18 Dec 2026 | Protected payment: 10 XLM swapped, minimum 5.8160929 USDC signed, 5.8748414 USDC paid                                                                                                                | D1          | [`f3494fd9…279525`](https://stellar.expert/explorer/testnet/tx/f3494fd952f25f46e3814d389766d61d39326a6c87b9155320ae8cece6279525)   |
| 18 Dec 2026 | Regression: Receive → Pay flow deployed on the new trigger                                                                                                                                           | D1          | [`e0a93516…a1eb89`](https://stellar.expert/explorer/testnet/tx/e0a935160c94f4f5d8a2271acb31ac03bed533a7aa5724ccf9f40d3379a1eb89)   |
| 18 Dec 2026 | Regression: Receive → Pay paid exactly 1 XLM                                                                                                                                                         | D1          | [`c5a338d4…ab3ae8`](https://stellar.expert/explorer/testnet/tx/c5a338d402091ac88fc3a6fe08c677afcd5d47e653a03568132362095bab3ae8)   |
| 18 Dec 2026 | Regression: execution-v1 Pay flow deployed on the new trigger                                                                                                                                        | D1          | [`fcba6664…0fa501`](https://stellar.expert/explorer/testnet/tx/fcba6664da8ba88836819b25b4c6763c619d5aa61ada25fd69998d8c750fa501)   |
| 18 Dec 2026 | Regression: execution-v1 payment (`execute_v1`) paid exactly 1 XLM                                                                                                                                   | D1          | [`cba5b15b…bea217`](https://stellar.expert/explorer/testnet/tx/cba5b15bd0b3607542ce284c228f9a7c3fde3f1de6edeb773af906dbadbea217)   |
| 18 Dec 2026 | Failure case: a protected payment sent after its quote expired is refused on-chain (`Error(Contract, #107)`); only the 0.0023863 XLM fee is charged                                                  | D1          | [`689657d8…e58256`](https://stellar.expert/explorer/testnet/tx/689657d8ec31addfa345805e220b95db9ccf8ea95b6d8566c47bf2ff38e58256)   |
| 18 Dec 2026 | Failure case: a protected payment whose signed minimum is above what the pool can return is refused on-chain by the Soroswap router (`Error(Contract, #507)`); only the 0.0024090 XLM fee is charged | D1          | [`aefa7108…1ca7b2`](https://stellar.expert/explorer/testnet/tx/aefa710828c5ea38a3de1485fb10da15b36d085432c79b1f5a835e31711ca7b2)   |
| 18 Dec 2026 | Unauthorized action: a third-party account calling the swapper's protected entry point directly is refused on-chain (`Error(Auth, InvalidAction)`); only the 0.0022947 XLM fee is charged            | D1          | [`dcec7b25…8c190c72`](https://stellar.expert/explorer/testnet/tx/dcec7b2521d19eac0f5453b3bfcbbefe11077bd357a629445b284a1e8c190c72) |

The lifetime extensions that keep these builds live are listed in
[`d1/06-testnet-uploads.json`](d1/06-testnet-uploads.json).

## Screenshots and recordings

| Item                                                                                                                                                                                         | Deliverable | File                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Protected swap flow: deploy review, Freighter signing screen, deployment page                                                                                                                | D1          | [`d1/10`](d1/10-swap-deploy-review.png), [`d1/11`](d1/11-swap-freighter-sign.png), [`d1/12`](d1/12-swap-deployment-page.png)                                                                                                                                       |
| Regression: Receive → Pay paid; execution-v1 Pay reviewed and paid                                                                                                                           | D1          | [`d1/13`](d1/13-regression-pay-result.png), [`d1/14`](d1/14-regression-execution-v1-review.png), [`d1/15`](d1/15-regression-execution-v1-result.png)                                                                                                               |
| stellar.expert copies (testnet is reset from time to time): the protected payment and its swap, the expired-quote failure, and the trigger and swapper contract pages with their WASM hashes | D1          | [`d1/19`](d1/19-protected-payment-explorer.png), [`d1/19b`](d1/19b-protected-payment-swap-trace-explorer.png), [`d1/20`](d1/20-expired-quote-failure-explorer.png), [`d1/21`](d1/21-trigger-contract-explorer.png), [`d1/22`](d1/22-swapper-contract-explorer.png) |

## API samples and records

| Item                                                                                                                                                                             | Deliverable | File                                                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Soroswap XLM/USDC liquidity read                                                                                                                                                 | D1          | [`d1/05-soroswap-liquidity.txt`](d1/05-soroswap-liquidity.txt)                                                                                                                                     |
| Template registry switch on staging                                                                                                                                              | D1          | [`d1/07-registry-switch.txt`](d1/07-registry-switch.txt)                                                                                                                                           |
| Wallet-signed checks with on-chain code hashes and exact balances                                                                                                                | D1          | [`d1/08-wallet-checks.json`](d1/08-wallet-checks.json)                                                                                                                                             |
| Protected payment events and raw RPC record                                                                                                                                      | D1          | [`d1/09-protected-payment.txt`](d1/09-protected-payment.txt), [`d1/09-protected-payment.getTransaction.json`](d1/09-protected-payment.getTransaction.json)                                         |
| Failure case on testnet: expired quote refused on-chain, with balances before and after and the raw RPC record                                                                   | D1          | [`d1/16-expired-quote-failure.txt`](d1/16-expired-quote-failure.txt), [`d1/16-expired-quote-failure.getTransaction.json`](d1/16-expired-quote-failure.getTransaction.json)                         |
| Failure case on testnet, simulation only: output below the signed minimum refused (`Error(Contract, #507)`)                                                                      | D1          | [`d1/17-below-minimum-simulation.txt`](d1/17-below-minimum-simulation.txt)                                                                                                                         |
| Unauthorized action on testnet, simulation only: a third party calling the swapper directly is refused (`Error(Auth, InvalidAction)`)                                            | D1          | [`d1/18-unauthorized-caller-simulation.txt`](d1/18-unauthorized-caller-simulation.txt)                                                                                                             |
| Failure case on testnet: the same below-minimum call, submitted and refused on-chain (`Error(Contract, #507)`), with balances before and after and the raw RPC record            | D1          | [`d1/23-below-minimum-failure.txt`](d1/23-below-minimum-failure.txt), [`d1/23-below-minimum-failure.getTransaction.json`](d1/23-below-minimum-failure.getTransaction.json)                         |
| Unauthorized action on testnet: the same direct call to the swapper, submitted and refused on-chain (`Error(Auth, InvalidAction)`), with how it was built and the raw RPC record | D1          | [`d1/24-unauthorized-caller-failure.txt`](d1/24-unauthorized-caller-failure.txt), [`d1/24-unauthorized-caller-failure.getTransaction.json`](d1/24-unauthorized-caller-failure.getTransaction.json) |

## Test results

| Item                                                | Deliverable | File                                                                         |
| --------------------------------------------------- | ----------- | ---------------------------------------------------------------------------- |
| Swapper contract tests                              | D1          | [`d1/01-swapper-contract-tests.txt`](d1/01-swapper-contract-tests.txt)       |
| Trigger contract tests                              | D1          | [`d1/02-trigger-contract-tests.txt`](d1/02-trigger-contract-tests.txt)       |
| End-to-end trigger → swapper → payer contract tests | D1          | [`d1/03-end-to-end-contract-tests.txt`](d1/03-end-to-end-contract-tests.txt) |
| `mutate_v1` acceptance with the new trigger         | D1          | [`d1/04-mutation-acceptance.txt`](d1/04-mutation-acceptance.txt)             |

## Scope

Only transactions produced on Stellar testnet during the sprint, from
[beta.app.paiflow.xyz](https://beta.app.paiflow.xyz) or through its developer API and SDK, are
listed here. D1 adds contract-level records: the two WASM uploads, and the protected payment and the
expired-quote failure, signed with the Stellar CLI because the app's payment-time quote approval
arrives in D3.
