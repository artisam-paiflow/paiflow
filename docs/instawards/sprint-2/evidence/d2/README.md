# D2 evidence: Verified Payments

Files for Deliverable 2. **Start with the [check matrix](08-check-matrix.md)**: it lists every check in SOW §6.1 and
the test that proves it, on the app path and on the API path.

Files 01–06 are the readable results of one local test run, one line per test (hosted CI is down); 07 is the same
run in the machine-readable JUnit format. In them, paths on the machine that ran the tests are replaced with
`<path>` and its name with `local`.

## Evidence for SOW §6.1

| File                                                                         | What it shows                                                                                                                                                                                                                                                                                             | What to look for                                                                                                          | Issue                             |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| [`01-preparation-and-check-tests.txt`](01-preparation-and-check-tests.txt)   | How a protected swap transaction is quoted, built and checked before it is returned for signing, and each check on its own: a valid transaction passes all of them, and one altered field is refused under that check's name                                                                              | 135 passed; the groups "one altered field, refused under its own check", "time_bounds" and "auth"                         | #1332                             |
| [`02-api-path-tests.txt`](02-api-path-tests.txt)                             | The developer API path, through the real routes and a real database: prepare, sign and submit; altered transactions and submissions with no stored intent refused before any RPC call; the last checks before sending; one send however often a payment is submitted; other kinds of deployment unchanged | 141 passed; "no stored intent: refused with no RPC call at all" and "altered after preparation, then signed by the payer" | #1333                             |
| [`03-app-path-tests.txt`](03-app-path-tests.txt)                             | The app path, through the new public server routes: the same kinds of case, plus what a stranger can and cannot do, and the rate limits                                                                                                                                                                   | 122 passed; the same two groups as in 02                                                                                  | #1334                             |
| [`04-intent-and-recognition-tests.txt`](04-intent-and-recognition-tests.txt) | The swap intent's format and storage; which deployments take the protected path, keep their old path or are refused; the existing submission routes refusing a protected swap                                                                                                                             | 236 passed; "createSwapIntent" and "row 8: the Pay settings against the deployed configuration"                           | #1331, #1333                      |
| [`05-simulation-and-expiry-tests.txt`](05-simulation-and-expiry-tests.txt)   | The simulation of the signed transaction before it is sent, and the job that closes prepared payments whose time limit has passed, only with proof from the ledger                                                                                                                                        | 77 passed; "simulation: refused by name"                                                                                  | #1332, #1333, #1343, #1345        |
| [`06-extended-test-files.txt`](06-extended-test-files.txt)                   | Eight older test files that D2 changed, run in full. D2's own lines are [listed below](#d2s-lines-in-file-06)                                                                                                                                                                                             | 397 passed                                                                                                                | #1333, #1334, #1343, #1345, #1348 |
| [`07-d2-tests.junit.xml`](07-d2-tests.junit.xml)                             | The JUnit file of the same run                                                                                                                                                                                                                                                                            | `tests="1108" failures="0" errors="0"`                                                                                    | #1335                             |
| [`08-check-matrix.md`](08-check-matrix.md)                                   | One row per SOW §6.1 check, with the exact test names and the file that holds each line; checks beyond §6.1 in a table of their own                                                                                                                                                                       | At submission, every check has a test on both paths                                                                       | #1335                             |
| [`09-full-suite.txt`](09-full-suite.txt)                                     | The result of the whole test suite on the same code                                                                                                                                                                                                                                                       | 8,756 passed, 28 skipped, 0 failed                                                                                        | #1335                             |

## Additional: two protected payments on testnet

**These are extra to SOW §6.1**, which asks only for repository links or PRs and automated test results for this
deliverable. They show each new path paying for real on Stellar testnet. Both were made on staging on 22 December
2026, signed by a script with new test wallets. They were **not** made through the app's trigger page or Freighter,
which come with D3, and they do **not** count towards the usage metrics in SOW §6.3.

| File                                                                                                                                       | What it shows                                                                                                                                                                                                                                                                                                                          | What to look for                                                                                                                                                              | Issue |
| ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| [`10-app-path-payment.txt`](10-app-path-payment.txt), [`10-app-path-payment.getTransaction.json`](10-app-path-payment.getTransaction.json) | A payment through the public app routes, on the same flow as D1's payment 09: [transaction `e3c0dab9…516ecc`](https://stellar.expert/explorer/testnet/tx/e3c0dab90d40e2cf6b8e9f56ec82d5e19a1edb60aad2e9dcf4b2d36c2e516ecc). What the payer signed, the result, the contract events, and the raw RPC record without the signed envelope | Status Success in ledger 6381547; signed minimum 5.7304138 USDC, recipient paid 5.7882967; fee 0.0426711 XLM                                                                  | #1335 |
| [`11-api-path-payment.txt`](11-api-path-payment.txt), [`11-api-path-payment.getTransaction.json`](11-api-path-payment.getTransaction.json) | A payment through the developer API, on a newly deployed flow: [transaction `e6ee15f0…05a2db`](https://stellar.expert/explorer/testnet/tx/e6ee15f00d8774c5e784f127372cc8704e61977bc69091a7bffb1e042805a2db). The same records, and why its network fee was so high                                                                     | Status Success in ledger 6384877; signed minimum 5.7291796 USDC, recipient paid 5.7870501; fee 85.7169769 XLM, almost all of it the price of new ledger storage               | #1335 |
| [`12-app-path-payment-explorer.png`](12-app-path-payment-explorer.png)                                                                     | stellar.expert page of payment 10, with the call expanded (the signature section is cut off)                                                                                                                                                                                                                                           | `execute_swap_v1` called with min_out `57304138`; the last USDC transfer pays `57882967` to `GC5Q…L6O6`                                                                       | #1335 |
| [`13-api-path-payment-explorer.png`](13-api-path-payment-explorer.png)                                                                     | stellar.expert page of payment 11, the same way                                                                                                                                                                                                                                                                                        | `execute_swap_v1` called with min_out `57291796`; the last USDC transfer pays `57870501` to `GC5Q…L6O6`; four "created persistent data" balance lines, the reason for the fee | #1335 |

## The test run

- **Code:** commit `77c26c53`, public
  [`37931c1a`](https://github.com/artisam-paiflow/paiflow/commit/37931c1addfe7a01329ea8f57511c0e1209bd65c) (the same
  files), in a clean checkout.
- **When and where:** 23 December 2026, 09:34 (UTC+8), locally, on Node v22.23.4 with a disposable PostgreSQL 16.
- **Result:** 21 test files, 1,108 tests passed, 0 failed, 0 skipped.
- **Stellar RPC is mocked.** These tests send nothing to the network.
- **Printed errors.** Four older tests in 06 cause a database error on purpose and print it. The printed text is in
  07 only; the tests pass.

The commands, from the repository root, after `pnpm install`. First **export `DATABASE_URL` in the shell**, pointing at
an **empty, disposable** local PostgreSQL. The tests delete rows, and they do not read `.env`: without the export they
use the default local `paiflow` database. The migration step creates the tables they need.

```bash
pnpm exec prisma migrate deploy
pnpm exec vitest run --maxWorkers=4 --reporter=verbose --reporter=junit \
  --outputFile.junit=junit.xml \
  tests/unit/swap-payments \
  tests/unit/stellar/signed-swap-simulation.test.ts \
  tests/unit/stellar/reconcile-expired-swap-intents.test.ts \
  tests/unit/stellar/overdue-swap-intents.test.ts \
  tests/unit/stellar/reconcile-control-intents.test.ts \
  tests/unit/stellar/soroban-errors.test.ts \
  tests/unit/stellar/soroswap.test.ts \
  tests/unit/subscription/expiry.test.ts \
  tests/unit/cron/reconcile-transactions.test.ts \
  tests/unit/deployments/retirement.test.ts \
  tests/unit/middleware-sandbox.test.ts \
  tests/unit/api/write-route-rate-limits.test.ts
```

## D2's lines in file 06

Rows marked † test fixes to earlier features (#1348). They are part of the 1,108 tests in the run, but are
[not claimed as D2 work](../../deliverables/d2.md#notes).

| Test file                           | What changed during D2                                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `subscription/expiry`               | The groups "expiry from one lookup, against a ledger read before it" and "the ledger read of a batch"               |
| `stellar/reconcile-control-intents` | The two "repairs a protected swap payment from its … receipt" tests                                                 |
| `stellar/soroban-errors`            | "the deposit trigger's error codes", shared by protected swaps and the plain `deposit` († for the plain `deposit`)  |
| `stellar/soroswap`                  | "says so when the router would pay out nothing", and the cases "a negative output" and "a zero for another input" † |
| `cron/reconcile-transactions`       | The four existing tests now also cover the expiry job and the backlog check                                         |
| `deployments/retirement`            | The two "answers an id that is not a UUID like an unknown one" tests †                                              |
| `middleware-sandbox`                | The lines that name `protected-swap`                                                                                |
| `api/write-route-rate-limits`       | The two lines that name `protected-swap`                                                                            |
