# D2 check matrix

One row per check that SOW §6.1 lists for Deliverable 2, with the exact name of the test that proves it.
To confirm one, open the results file beside it and search for the name: it is there word for word, with a ✓ in
front. The results are from one run on 23 December 2026 at public commit `37931c1a`
([details](README.md#the-test-run)).

SOW §6.1, verbatim: "Test results showing valid transactions accepted and altered transactions rejected for
each new check: amount, tokens, minimum and expiry, time bounds, authorization entries and recipient, plus
API protected-swap submissions with no stored intent."

**How to read it.** There are two moments and two paths.

- **At preparation**, Paiflow builds the transaction and checks it before returning it for signing. **At
  submission**, Paiflow checks the signed transaction against the stored intent before sending it.
- **The app path** is `POST /api/deployments/:id/protected-swap/prepare` and `…/submit`. **The API path** is
  `POST /api/v1/deployments/:id/execute` and `…/execute/submit`. The tests in 02 and 03 call the real routes with
  a real PostgreSQL database, and the protected swap code runs in full. Stellar RPC is mocked, and so are the services
  around that code, such as Redis and event polling.

## Valid transactions accepted

| Where                                                                         | Test                                                                                                                                |
| ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Preparation, shared by both paths ([01](01-preparation-and-check-tests.txt))  | `the prepared transaction > is one unsigned execute_swap_v1 call by the payer, encoding the intent`                                 |
| Every field check, at both moments ([01](01-preparation-and-check-tests.txt)) | `a valid prepared swap transaction > passes every check at preparation and at submission, without RPC`                              |
| App path: prepare, sign, submit ([03](03-app-path-tests.txt))                 | `prepare, sign, submit, with no login and no token > wait=true, the default: sends the prepared transaction and returns its result` |
| API path: prepare, sign, submit ([02](02-api-path-tests.txt))                 | `prepare, sign, submit > wait=true: accepts the prepared transaction and returns its result`                                        |

## At submission: altered transactions rejected

For the fields of the transaction, each test prepares a payment through the route, changes one thing, signs the
changed transaction with the payer's key and submits it. The refusal names the check, and the test also asserts
that **no RPC call is made at all**. The same holds for a missing intent.

The recipient is not in the transaction; it is stored in the deployed Pay contract. That test changes the
contract's recipient after preparation. Reading the contract is an RPC read, and the test asserts that the
transaction is never sent.

| §6.1 check                           | App path ([03](03-app-path-tests.txt))                                                                                                            | API path ([02](02-api-path-tests.txt))                                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Amount                               | `altered after preparation, then signed by the payer: refused by name, no RPC call > amount: a different XLM amount`                              | `altered after preparation, then signed by the payer: refused by name, no RPC call > amount: a different XLM amount`                     |
| Tokens (XLM in)                      | `altered after preparation, then signed by the payer: refused by name, no RPC call > tokens: a different input token`                             | `altered after preparation, then signed by the payer: refused by name, no RPC call > tokens: a different input token`                    |
| Tokens (USDC out)                    | `altered after preparation, then signed by the payer: refused by name, no RPC call > tokens: a different output token`                            | `altered after preparation, then signed by the payer: refused by name, no RPC call > tokens: a different output token`                   |
| Minimum                              | `altered after preparation, then signed by the payer: refused by name, no RPC call > minimum: a min_out one stroop lower`                         | `altered after preparation, then signed by the payer: refused by name, no RPC call > minimum: a min_out one stroop lower`                |
| Expiry                               | `altered after preparation, then signed by the payer: refused by name, no RPC call > expiry: a later expires_at_ledger`                           | `altered after preparation, then signed by the payer: refused by name, no RPC call > expiry: a later expires_at_ledger`                  |
| Time bounds                          | `altered after preparation, then signed by the payer: refused by name, no RPC call > time_bounds: a later maxTime`                                | `altered after preparation, then signed by the payer: refused by name, no RPC call > time_bounds: a later maxTime`                       |
| Authorization entries                | `altered after preparation, then signed by the payer: refused by name, no RPC call > auth: an authorization without the nested transfer`          | `altered after preparation, then signed by the payer: refused by name, no RPC call > auth: an authorization without the nested transfer` |
| Recipient                            | `the last checks before a first send: nothing is sent and the intent stays payable > recipient: the live Pay contract pays someone else`          | `the last checks before a first send: nothing is sent and the intent stays payable > recipient: the live Pay contract pays someone else` |
| Protected swap with no stored intent | `no stored intent: refused with no RPC call at all > a well-formed swap payment Paiflow never prepared` (§6.1 asks for this on the API path only) | `no stored intent: refused with no RPC call at all > a well-formed swap payment Paiflow never prepared`                                  |

The API path has nine more no-intent cases in [02](02-api-path-tests.txt), such as another nonce, another payer's
intent and another deployment's intent.

## At preparation: mismatched transactions rejected

Both paths prepare through the same code (`prepareSwapPayment` in
[`service.ts`](https://github.com/artisam-paiflow/paiflow/blob/37931c1a/lib/swap-payments/service.ts)), so these
checks exist once and are tested once. **Only the recipient check is also tested through each route.** A caller
cannot alter the other fields at this point, because Paiflow builds the transaction itself. Their tests give
the shared code a mismatched transaction directly; there is no separate app test and API test for them.

| §6.1 check            | The shared check ([01](01-preparation-and-check-tests.txt))                                                                                                                                                                                                                       | A second shared check: the storage step or, for the recipient, recognition                                                                        |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Amount                | `one altered field, refused under its own check > amount: a different XLM amount`                                                                                                                                                                                                 | `createSwapIntent > refuses an intent whose amount is not the transaction's` ([04](04-intent-and-recognition-tests.txt))                          |
| Tokens (XLM in)       | `one altered field, refused under its own check > tokens: a different input token (asset)`                                                                                                                                                                                        | `createSwapIntent > refuses an intent whose input token is not the transaction's` ([04](04-intent-and-recognition-tests.txt))                     |
| Tokens (USDC out)     | `one altered field, refused under its own check > tokens: a different output token (asset_out)`                                                                                                                                                                                   | `createSwapIntent > refuses an intent whose output token is not the transaction's` ([04](04-intent-and-recognition-tests.txt))                    |
| Minimum               | `one altered field, refused under its own check > minimum: a min_out -1n stroop from the approved one`<br>`one altered field, refused under its own check > minimum: a min_out 1n stroop from the approved one`                                                                   | `createSwapIntent > refuses an intent whose minimum is not the transaction's` ([04](04-intent-and-recognition-tests.txt))                         |
| Expiry                | `one altered field, refused under its own check > expiry: a different expires_at_ledger`<br>`an asked expiry > is accepted when it is the quote's ledger + 12 and refused under expiry otherwise`                                                                                 | `createSwapIntent > refuses an intent whose ledger expiry is not the transaction's` ([04](04-intent-and-recognition-tests.txt))                   |
| Time bounds           | `time_bounds: one altered transaction each > refuses maxTime one second later`<br>`time_bounds: one altered transaction each > refuses no time bounds`                                                                                                                            | `createSwapIntent > refuses an intent whose maxTime is not the transaction's` ([04](04-intent-and-recognition-tests.txt))                         |
| Authorization entries | `auth: one altered authorization each > refuses a missing entry`<br>`auth: one altered authorization each > refuses a nested transfer to another address`<br>`RPC answers a preparation refuses > never returns a transaction whose authorization RPC did not record as expected` | None: this step does not compare the nested transfer                                                                                              |
| Recipient             | `wiring and recipient: the live contracts and the stored intent > recipient: refuses a Pay recipient changed since preparation`                                                                                                                                                   | `row 8: the Pay settings against the deployed configuration > refuses a different on-chain recipient` ([04](04-intent-and-recognition-tests.txt)) |

The recipient check through each route:

| Path                              | Test                                                                                                                        |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| App ([03](03-app-path-tests.txt)) | `a preparation that cannot be protected stores and returns nothing > recipient: a live Pay contract that pays someone else` |
| API ([02](02-api-path-tests.txt)) | `a preparation that cannot be protected stores and returns nothing > recipient: a live Pay contract that pays someone else` |

## Extra checks, beyond the §6.1 list

The SOW does not list these. They are kept apart so that the tables above hold exactly what it asks for.

| Extra check                              | What it stops                                                                                                                                                  | App path ([03](03-app-path-tests.txt))                                                                                                                                 | API path ([02](02-api-path-tests.txt))                                                                                                                                                        |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Envelope: the exact prepared transaction | Any other change, such as the fee, memo or sequence number. New on the API path only; app submissions already had to match exactly, so it is not claimed there | `altered after preparation, then signed by the payer: refused by name, no RPC call > envelope: a raised fee`                                                           | `altered after preparation, then signed by the payer: refused by name, no RPC call > envelope: a raised fee`                                                                                  |
| Floor                                    | A stored minimum below the lowest one allowed for the quote                                                                                                    | `the prepared transaction itself is looked up once before it is refused (decision 16) > floor: a payment the network does not have is refused by name, with its hash`  | `the prepared transaction itself is looked up once before it is refused (decision 16) > floor, ?wait=true: a payment the network does not have is refused by name, with its reason and hash`  |
| Simulation                               | Sending a transaction that already fails in a trial run on RPC                                                                                                 | `the last checks before a first send: nothing is sent and the intent stays payable > simulation: a failing simulation`                                                 | `the last checks before a first send: nothing is sent and the intent stays payable > simulation: a failing simulation`                                                                        |
| Wiring and code hashes, at submission    | A contract in the flow that no longer runs the trusted code                                                                                                    | `the last checks before a first send: nothing is sent and the intent stays payable > wiring: the live swapper no longer runs the trusted code`                         | `the last checks before a first send: nothing is sent and the intent stays payable > wiring: the live swapper no longer runs the trusted code`                                                |
| Wiring and code hashes, at preparation   | The same, before anything is returned for signing                                                                                                              | `a preparation that cannot be protected stores and returns nothing > wiring: a live contract that does not run the trusted code`                                       | `a preparation that cannot be protected stores and returns nothing > wiring: a live contract that does not run the trusted code`                                                              |
| Expired before the first send            | Sending a payment after its time limit                                                                                                                         | `the prepared transaction itself is looked up once before it is refused (decision 16) > expiry: a payment the network does not have is refused by name, with its hash` | `the prepared transaction itself is looked up once before it is refused (decision 16) > expiry, ?wait=true: a payment the network does not have is refused by name, with its reason and hash` |
| Single send                              | Sending the same signed payment twice                                                                                                                          | `already sent: one send, however often it is submitted > returns the stored status without re-checking or simulating`                                                  | `already sent: one send, however often it is submitted > two simultaneous submits of one signed transaction send it once`                                                                     |
| Plain `deposit`                          | An unprotected payment sent through the protected path                                                                                                         | `not a protected swap payment: refused with no RPC call > a plain deposit into this deployment's trigger`                                                              | `not a protected swap payment: refused with no RPC call > a plain deposit into this deployment's trigger`                                                                                     |

Two older protections also have tests, and are not claimed as new. The payer's signature is checked on both
paths. The existing submission routes refuse an `execute_swap_v1` transaction because of allowlists they already
had, for example `a signed execute_swap_v1 payment on the existing submission routes > submit-trigger refuses it` ([04](04-intent-and-recognition-tests.txt)).

## Deployments that do not change

These tests prove which path a request takes. The older payment builders and services behind those paths are replaced
by stand-ins here. D2 did not change those files, only some shared helpers they use, such as clearer contract error
messages (#1348).

| What stays the same on the API path          | Test ([02](02-api-path-tests.txt))                                                                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Non-swap deposits                            | `every other deployment keeps its path, with no new RPC call > Receive -> Pay: prepares and submits the plain deposit`                      |
| Swap deployments without the new entry point | `every other deployment keeps its path, with no new RPC call > an old swap deployment: prepares and submits the plain deposit`              |
| Swap → Split                                 | `every other deployment keeps its path, with no new RPC call > Swap -> Split: prepares and submits the plain deposit`                       |
| Policy (execution-v1) payments               | `every other deployment keeps its path, with no new RPC call > policy-v1: its own branch runs first`                                        |
| Conditional payments                         | `every other deployment keeps its path, with no new RPC call > version 2: its own branch runs first, and a conditional deployment needs it` |

The new app routes refuse every deployment that does not take protected swaps, for example
`a deployment that does not take protected swaps is refused on both routes > an old swap deployment: no RPC call, no row` ([03](03-app-path-tests.txt)).
Those deployments keep using the existing trigger page and routes.
