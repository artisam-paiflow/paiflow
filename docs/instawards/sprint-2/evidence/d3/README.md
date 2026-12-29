# D3 evidence: Quote-Bound Transactions

Files for Deliverable 3. **Start with the [test map](07-test-map.md)**: it lists the tests that SOW §6.1 asks for, by
name.

**Status, 30 December 2026: not complete.** The test results are here. The staging screenshots, the two payments and the
phone check of the finished page are **PENDING**.

## Evidence for SOW §6.1

| File                                                                     | What it shows                                                                                                                                                                                          | What to look for                                                                                                    | Issue               |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- | ------------------- |
| [`01-payment-page-tests.txt`](01-payment-page-tests.txt)                 | The payment page: quote, approval, countdown, expiry, new quote, price change, signing and result. The wallet and the server are made up                                                               | 153 passed; the groups "an expired quote is never given to the wallet", "the countdown" and "a new quote"           | #1397, #1398        |
| [`02-page-with-server-tests.txt`](02-page-with-server-tests.txt)         | The same page with the real server routes and a real database: every previewed value compared with the transaction the wallet is given and the stored payment. Also, which page each kind of flow gets | 9 passed; "the previewed values match the transaction the wallet is given and the stored payment"                   | #1397               |
| [`03-quote-terms-tests.txt`](03-quote-terms-tests.txt)                   | The terms the server returns, each recipient's own minimum, the quote's clock, the price comparison and the messages for a payer who can't pay                                                         | 160 passed; "terms, stored intent and transaction agree"                                                            | #1396, #1397, #1398 |
| [`04-status-and-old-route-tests.txt`](04-status-and-old-route-tests.txt) | The final status of a payment, given only on proof; the old payment requests refusing these flows, and every other flow unchanged                                                                      | 86 passed; "trigger prepares nothing and asks for a reload, with no RPC call"                                       | #1396, #1399        |
| [`05-extended-test-files.txt`](05-extended-test-files.txt)               | Eleven older test files that D3 changed, run in full. Most of their tests are older than D3                                                                                                            | 357 passed                                                                                                          | #1396–#1399         |
| [`06-d3-tests.junit.xml`](06-d3-tests.junit.xml)                         | The JUnit file of the same run                                                                                                                                                                         | `tests="765" failures="0" errors="0"`                                                                               | #1400               |
| [`07-test-map.md`](07-test-map.md)                                       | Each test that §6.1 and §6.3 ask for, with its exact name                                                                                                                                              | A line for every case                                                                                               | #1400               |
| [`08-full-suite.txt`](08-full-suite.txt)                                 | The result of the whole test suite and the other checks                                                                                                                                                | 9,488 passed, 28 skipped, 0 failed                                                                                  | #1400               |
| **PENDING:** `10` to `13`, screenshots                                   | The page on staging: fresh, expiring, expired and re-quoted                                                                                                                                            | The countdown; no **Approve and sign** button after expiry; the previous price beside the new one                   | #1400               |
| **PENDING:** `14` and `15`, two payments                                 | Two payments through the finished page, each with its own hash                                                                                                                                         | The approved values, the signed values, the swap output and the recipient's credit, checked against RPC and Horizon | #1400               |

If the testnet price doesn't move between the two quotes, the re-quoted screenshot will say "New quote: same price". The
tests in 01 then show the price change.

## Additional: three phone payments on an earlier build

**These do not count as the two payments above.** They were made on 29 December 2026 before the page was finished: it
had no countdown, price comparison or clearer confirmation yet.

| File                                                                                                                                                                                       | What it shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | What to look for                                                              | Issue |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----- |
| [`09-phone-payments-earlier-build.txt`](09-phone-payments-earlier-build.txt), [`09-phone-payments-earlier-build.getTransaction.json`](09-phone-payments-earlier-build.getTransaction.json) | Three payments from an Android phone with Freighter, on staging: [`fb1ec009…c4f090`](https://stellar.expert/explorer/testnet/tx/fb1ec0093b84668c21bb655b9a679ee6d54ad5f7004971e44c6f67d016c4f090), [`c5f7cc3d…245601`](https://stellar.expert/explorer/testnet/tx/c5f7cc3d78d23a67ae25bcb48049c729264eb7b19c406df68106d49607245601) and [`9fe72fed…980766`](https://stellar.expert/explorer/testnet/tx/9fe72feddb01bb31108b6ba3b887825d74bccca1f2119992c0e039e430980766). What was signed, the result, and the raw RPC records without the signed envelopes | Status SUCCESS three times; each recipient credit is above the signed minimum | #1397 |

## The test run

- **Code:** private commit `b4e4ec8b`, in a clean checkout. It has the same files as public
  [`96c5d37f`](https://github.com/artisam-paiflow/paiflow/commit/96c5d37f), except for the alpha testers' guides under `docs/`, which no test here reads.
- **When and where:** 30 December 2026, 07:39 (UTC+8), locally because hosted CI is down, on Node v22.23.4 with a disposable PostgreSQL 16.
- **Result:** 22 test files, 765 tests passed, 0 failed, 0 skipped. These are all the test files that D3 added or changed.
- **Stellar RPC and the wallets are made up.** These tests send nothing to the network, and use no real wallet or phone.
- In the results, paths on the machine that ran the tests are replaced with `<path>` and its name with `local`.

The commands, from the repository root, after `pnpm install`. First **export `DATABASE_URL` in the shell**, pointing at
an **empty, disposable** local PostgreSQL. The tests delete rows, and they do not read `.env`: without the export they
use the default local `paiflow` database.

```bash
pnpm exec prisma migrate deploy
pnpm exec vitest run --maxWorkers=4 --reporter=verbose --reporter=junit \
  --outputFile.junit=junit.xml \
  tests/unit/deploy/swap-payment-form.test.tsx \
  tests/unit/deploy/use-quote-countdown.test.tsx \
  tests/unit/deploy/before-wallet-request.test.ts \
  tests/unit/deploy/swap-payment-page.test.tsx \
  tests/unit/swap-payments/terms.test.ts \
  tests/unit/swap-payments/quote-clock.test.ts \
  tests/unit/swap-payments/compare-quotes.test.ts \
  tests/unit/swap-payments/payer-prepare-error.test.ts \
  tests/unit/swap-payments/app-path.test.ts \
  tests/unit/swap-payments/tx-status.test.ts \
  tests/unit/swap-payments/old-trigger-routes.test.ts \
  tests/unit/swap-payments/api-path.test.ts \
  tests/unit/swap-payments/existing-submission-routes.test.ts \
  tests/unit/api/tx-status.test.ts \
  tests/unit/tx-status-poll.test.ts \
  tests/unit/deploy/contract-call-wallet.test.tsx \
  tests/unit/deploy/selected-wallet-connection.test.ts \
  tests/unit/deploy/wallet-reuse.test.tsx \
  tests/unit/deploy/trigger-safety.test.tsx \
  tests/unit/deploy/conditional-hosted-payment-pages.test.tsx \
  tests/unit/hosted-execution/conditional-trigger-gate.test.tsx \
  tests/unit/hosted-execution/public-projection.test.tsx
```

## D3's lines in file 05

| Test file                                                                                                                    | What changed during D3                                                            |
| ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `swap-payments/api-path`                                                                                                     | "keeps the partner's own text for a payer who can't pay"                          |
| `swap-payments/existing-submission-routes`                                                                                   | Two lines: the message of the old route, and the shape of a prepared payment      |
| `api/tx-status`                                                                                                              | A stand-in for the new swap status lookup, which has its own tests in file 04     |
| `tx-status-poll`                                                                                                             | "takes a longer budget from its caller, and keeps 60 seconds otherwise"           |
| `deploy/contract-call-wallet`                                                                                                | The made-up wallet answers with the page's own network                            |
| `deploy/selected-wallet-connection`                                                                                          | The network is now read when a browser extension first connects                   |
| `deploy/wallet-reuse`                                                                                                        | The network check and the refused connection on a first connection                |
| `deploy/trigger-safety`                                                                                                      | The group "a page opened before its deployment took protected swaps only (#1399)" |
| `deploy/conditional-hosted-payment-pages`, `hosted-execution/conditional-trigger-gate`, `hosted-execution/public-projection` | A stand-in for the new page, which these tests do not use                         |

`swap-payments/app-path`, in file 03, is also older: D3 added the tests about the terms, the server's time and the payer's
messages.
