# D3 test map

One line for each test that SOW §6.1 and §6.3 ask for in Deliverable 3, with its exact name. To confirm one, open the
results file beside it and search for the name: it is there word for word, with a ✓ in front. The results are from one
run on 30 December 2026 ([details](README.md#the-test-run)).

SOW §6.1, verbatim: "Tests showing an expired quote can’t be signed, a price change from the previous quote is
highlighted on re-quote, and the previewed values match the signed transaction."

**How to read it.** Results 01 are UI tests: the real page, with the wallet and the server made up. Results 02 are the
integration test: the real page, the real server routes and a real PostgreSQL database. Only Stellar RPC, the wallet and a few
services around them, such as Redis, are made up.

## An expired quote can't be signed

**Target 0, result 0** (§6.3, "UI test"). In each of these the wallet is never asked to sign.

| Case                                                                                                                       | Test                                                                                                                         | Results                         |
| -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| The button is pressed after the cut-off                                                                                    | `an expired quote is never given to the wallet > a press after the cut-off, before the page noticed`                         | [01](01-payment-page-tests.txt) |
| Nothing is pressed: the button goes away by itself, for mouse and keyboard                                                 | `the countdown > replaces the sign button at the cut-off with no press, for the pointer and the keyboard`                    | [01](01-payment-page-tests.txt) |
| Not even for one frame                                                                                                     | `the countdown > has no sign button in the very frame that says the quote expired`                                           | [01](01-payment-page-tests.txt) |
| The wallet is slow to confirm its account after the press                                                                  | `an expired quote is never given to the wallet > a slow account check after the press`                                       | [01](01-payment-page-tests.txt) |
| The page was paused just before the wallet would be asked                                                                  | `an expired quote is never given to the wallet > a page paused during the extension's last account read, answered on resume` | [01](01-payment-page-tests.txt) |
| The quote arrives minutes late                                                                                             | `an expired quote is never given to the wallet > a prepare response handled minutes late`                                    | [01](01-payment-page-tests.txt) |
| The payer returns to a paused page                                                                                         | `an expired quote is never given to the wallet > a page resumed after expiry, whose timers were paused`                      | [01](01-payment-page-tests.txt) |
| The device's clock is wrong                                                                                                | `an expired quote is never given to the wallet > a device clock that is hours ahead`                                         | [01](01-payment-page-tests.txt) |
|                                                                                                                            | `an expired quote is never given to the wallet > a device clock that is hours behind`                                        | [01](01-payment-page-tests.txt) |
|                                                                                                                            | `an expired quote is never given to the wallet > a device clock set back while the quote is shown`                           | [01](01-payment-page-tests.txt) |
| In Lantern's own frame                                                                                                     | `Lantern's own frame > is not asked to sign after a slow account read, such as while it waits to be unlocked`                | [01](01-payment-page-tests.txt) |
| The last check, for a browser extension. The same test runs for Lantern's extension, Lantern's own frame and WalletConnect | `a browser extension > never asks the wallet when the hook refuses, and releases the record`                                 | [01](01-payment-page-tests.txt) |

Paiflow can't take back a request that the wallet already shows. A signature that comes back late is never
submitted:

| Case                                     | Test                                                                                                                                        | Results                         |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| A signature arrives after the time limit | `the time limit with the wallet open > ends the wait, never submits a late signature, and lets the payer start again once expiry is proven` | [01](01-payment-page-tests.txt) |
| It arrives before the page has noticed   | `the time limit with the wallet open > does not submit a signature that arrives after the limit but before the page noticed`                | [01](01-payment-page-tests.txt) |
| It comes from a phone wallet             | `a phone wallet over WalletConnect > closes its dialog at the time limit, and never submits a late signature`                               | [01](01-payment-page-tests.txt) |

[How "0" is counted](../../deliverables/d3.md#how-the-sow-wording-is-read) has the two limits in plain words.

The page was also used on testnet with a real wallet, where two requests ended with an expired quote and nothing paid
([14](14-app-payment-1.txt)). That is one session; the tests above are the evidence for the target.

## A price change is highlighted on re-quote

| Case                                      | Test                                                                             | Results                         |
| ----------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------- |
| Higher                                    | `a new quote > shows a price that went up`                                       | [01](01-payment-page-tests.txt) |
| Lower                                     | `a new quote > shows a price that went down`                                     | [01](01-payment-page-tests.txt) |
| Unchanged, and says so                    | `a new quote > shows a price that went unchanged`                                | [01](01-payment-page-tests.txt) |
| Only the estimate changed                 | `a new quote > shows a price that went in the estimate alone`                    | [01](01-payment-page-tests.txt) |
| The new quote needs a new approval        | `a new quote > needs a new approval, and only its own transaction can be signed` | [01](01-payment-page-tests.txt) |
| The difference itself, to the last stroop | `compareQuotes > 99000000 then 99000001: up by 1`                                | [03](03-quote-terms-tests.txt)  |

On staging the testnet price did not move, so the [screenshot of a new quote](13-new-quote.png) shows an unchanged price. The
tests above show the changes.

## The previewed values match the signed transaction

**Target 100%, result 100%** (§6.3, "integration test"). Every value on the page is compared in one test, run for four Pay
settings.

| Case                                    | Test                                                                                                                                                        | Results                             |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Full amount                             | `a protected swap deployment > the previewed values match the transaction the wallet is given and the stored payment: Pay the full amount`                  | [02](02-page-with-server-tests.txt) |
| Percentage                              | `a protected swap deployment > the previewed values match the transaction the wallet is given and the stored payment: Pay 12.5%`                            | [02](02-page-with-server-tests.txt) |
| Fixed amount, below the minimum         | `a protected swap deployment > the previewed values match the transaction the wallet is given and the stored payment: Pay a fixed amount below the minimum` | [02](02-page-with-server-tests.txt) |
| Fixed amount, above it                  | `a protected swap deployment > the previewed values match the transaction the wallet is given and the stored payment: Pay a fixed amount above it`          | [02](02-page-with-server-tests.txt) |
| All seven items are on the page         | `quote and approval > shows all seven items of the SOW's preview, and the network chip`                                                                     | [01](01-payment-page-tests.txt)     |
| The wallet is asked only after approval | `quote and approval > quotes only after the wallet is connected, and asks for a signature only after approval`                                              | [01](01-payment-page-tests.txt)     |

| Value on the page                                                                              | Compared with                                                                 |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| XLM amount, approved minimum, XLM and USDC tokens, trigger contract, paying wallet, time limit | The transaction bytes that the wallet is given to sign                        |
| Recipient, estimated USDC, swap contract, Pay contract                                         | The payment stored for that transaction's hash, and the test's own deployment |
| Recipient's guaranteed minimum                                                                 | The amount expected for that Pay setting                                      |
| Network                                                                                        | Testnet, whose passphrase is used to read the transaction and its hash        |

The shown expiry is a time of day on the device's clock, so it is compared to within one second.

The transaction that is then sent has the same hash as the one the wallet was given.

A real payment was compared in the same way: see [15](15-app-payment-2.txt).

## Other flows keep their page

| Case                     | Test                                                                           | Results                             |
| ------------------------ | ------------------------------------------------------------------------------ | ----------------------------------- |
| Swap → Split             | `which screen a deployment gets > Swap → Split keeps today's screen`           | [02](02-page-with-server-tests.txt) |
| Receive → Pay            | `which screen a deployment gets > Receive → Pay keeps today's screen`          | [02](02-page-with-server-tests.txt) |
| An older swap deployment | `which screen a deployment gets > an old swap deployment keeps today's screen` | [02](02-page-with-server-tests.txt) |
