# Quote approval on the payment page

> **Decided 2026-12-28.** This record fixes the design of Instawards Sprint 2, Deliverable 3, before
> any code is written, so #1396–#1399 implement one agreed design. **Owner decisions** 1–6 were made
> on 2026-12-28 and are in epic #1266. Everything else is a **design choice** made here, which the
> implementing issues may correct with a reason. File and line references are to `develop` at
> `26f3cdf5` and describe the code as it was then. For what the code does later, read the code.
> **Updated 2026-12-29** with #1398: the owner's decisions after the first desktop and phone tests are
> in ["After the first tests"](#after-the-first-tests-1398), and the sections they change were updated.

**SOW:** Deliverable 3, [`../instawards/sprint-2/sow.md`](../instawards/sprint-2/sow.md) §3.10,
§4.1, §5.1 week 3, §6.1, §6.3 · **Date:** 2026-12-28 · **Network:** Stellar testnet only ·
**Builds on:** [D1](./2026-12-17-protected-swap-entry-point.md) and
[D2](./2026-12-21-verified-swap-payments.md)

## Problem

D2 built the server half: `protected-swap/prepare` quotes, builds, checks and stores a payment, and
`protected-swap/submit` sends only that payment. `/trigger/:deploymentId` does not use it. It signs a
plain `deposit` (`components/deploy/trigger-button.tsx:557-564`), so the payer sees no quote, no
minimum and no expiry.

Two gaps stand in the way:

- The prepare response has four fields and nothing to preview (`lib/swap-payments/service.ts:166-172`).
- `tx-status` cannot prove that a swap payment expired. `walletSubmissionHasExpired()` reads
  `WalletSubmissionPreparation` and the deploy transaction
  (`lib/stellar/wallet-submission-expiry.ts:42-71`), and swap payments are `WalletControlIntent` rows.
  A payer whose quote expired in the wallet could not pay again from that browser.

## Goals

1. The payer approves one specific quote before the wallet is asked for anything.
2. What the page shows is what the server stored and what the wallet signs.
3. An expired quote cannot be signed from the page, and the payer can always get a new one.
4. Every other flow on `/trigger/:id` keeps today's screen.

## Non-goals

- API, OpenAPI and SDK changes, caller-set limits and structured error codes (D4).
- Quotes for Swap → Split or any other flow; contract changes; mainnet.
- Automatic refresh of a quote.
- Stopping a direct `deposit` call on the contract. Anyone can still make one outside Paiflow, and no
  server can prevent it.

## Owner decisions (2026-12-28)

1. **The quote comes after connecting the wallet.** Connect, prepare, then show the stored values.
   There is no public quote route and no change to D2's rules. SOW §3.10 lists quote, approve, then
   build. Here the transaction is built first, and nothing is signed before approval.
2. **A quote stays valid for 50 seconds** (`SWAP_VALIDITY_SECONDS`), including reading, approving and
   signing. It is timed on a real phone once #1397 works, and lengthened only if payers run out of
   time.
3. **The payer cannot change the minimum.** They approve the server's minimum or do not pay.
4. **The recipient's guaranteed minimum is the main figure**, with the swap's `min_out` beside it when
   they differ. Fixed-amount Pay after a swap stays allowed, and the page says when USDC stays in the
   Pay contract.
5. **Swap → Split stays on the plain `deposit`.** `d3.md` says that it is not covered.
6. **The four phone-check suggestions go on the new screen.** Three of them are also fixed for other
   flows in #1401. A lasting result for other flows is #452, after D3.

## Design

### Which screen a deployment gets

`app/trigger/[deploymentId]/page.tsx` calls `recogniseSwapSnapshots(d)`
(`lib/swap-payments/recognition.ts:183`) after its existing `notFound()` check (`:74-80`), so
conditional, policy-v1 and closed deployments are already settled. It reads the database row only.

| Answer                              | Screen                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| `candidate`                         | The new screen                                                                  |
| `refused`                           | "This payment page can't take payments", with no pay button. Never the old one. |
| `legacy`, `policy` or `conditional` | Today's behaviour                                                               |

A `candidate` or `refused` deployment on another network is `notFound()`, as policy-v1 deployments
are (`:52`). The live contracts are checked by prepare, whose refusal the screen shows.

### Components

- **`components/deploy/swap-payment-form.tsx`**: the new screen's state and actions.
- **`components/deploy/swap-quote-preview.tsx`**: draws the terms. No fetching. It shows all seven SOW
  §4.1 items: XLM amount, USDC recipient, estimated USDC output, approved minimum, expiry countdown,
  network and contract IDs. The recipient's own minimum comes first (owner decision 4), then what stays
  in the Pay contract and the recipient. On a phone the sign button stays in view, so those three must be
  visible with it. The trustline warning is above the terms.
- **`trigger-button.tsx` is not changed.** It connects, prepares and signs in one run, and all five of
  its wallet entry points end in `submitTrigger()` (`:544`). Stopping it halfway for approval would touch
  every flow. The review-then-sign screen for policy payments already has the right shape: it holds
  one connection between two steps (`components/deploy/hosted-payment-form.tsx:276-296`, `:419-487`).

The new screen reuses these shared pieces as they are:

| Need                                                   | Existing code                                                                                                                              |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Connect: extensions, saved wallet, phone picker, retry | `connectSelectedWallet()` (`selected-wallet-connection.ts:346`)                                                                            |
| Drop a wallet forgotten in another tab                 | `useDropForgottenConnection()`, `wasForgotten()` (`saved-wallet.ts`)                                                                       |
| "Approve in Freighter" dialog on a phone               | Built into that connection (`promptedWalletConnect`, `:57`)                                                                                |
| Record before signing, release after a refusal         | `signWithRecovery()` (`lib/wallet-signing-recovery.ts:57`)                                                                                 |
| Pending record and lock                                | `lib/contract-call-pending.ts`, with the same key as the old screen                                                                        |
| Follow a sent payment                                  | `pollTxStatus()` (`lib/tx-status-poll.ts`)                                                                                                 |
| Other unresolved actions on this deployment            | `assertNoPendingDeploymentRequest()`, `readAllowancePendingHash()`, as `trigger-button.tsx` does                                           |
| Recipient without a USDC trustline                     | `TrustlineWarnings` with the page's `checkPayoutTrustlines()` result, as `TriggerClient` does. Without that trustline the payment reverts. |

**Lantern's own frame** is the one path `connectSelectedWallet()` does not have. When
`selectLanternWallet(network)` returns a wallet (`components/deploy/lantern-wallet.ts:307`), the screen
uses its `getAddress()` and `signTransaction()` as the connection, passes both the attempt's abort
signal, and calls `disconnect()` on unmount. The Lantern browser extension on desktop goes through
`connectSelectedWallet()`.

`TriggerClient` keeps the old screen. Its header gets the network chip
(`data-testid="network-chip"`), and so do the new screen and the refused message.

### States

```
amount ──▶ connecting ──▶ quoting ──▶ quoted ──5 s left──▶ expired ──Get a new quote──▶ connecting
                                       │  ▲
                       Approve and sign│  │wallet refused, or was never asked
                                       ▼  │
                                      signing ──maxTime, or no clear answer──▶ resolving
                                       │                                          │
                                 signed│in time                                   │final answer
                                       ▼                                          ▼
                                   submitting ──▶ confirming or refused ──▶ paid, failed or expired
                                                          │
                                          no final answer └──▶ unknown ──Check status──▶ confirming
```

| State                   | What the payer sees                                                        | Leaves when                                                                                                                                                                            |
| ----------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `amount`                | Amount field, saved wallet notice, one button                              | A valid amount and a press → `connecting`                                                                                                                                              |
| `connecting`, `quoting` | Progress, amount locked                                                    | Prepared → `quoted`. Cancelled or failed → `amount`, with the reason                                                                                                                   |
| `quoted`                | Preview, countdown, "Approve and sign". `fresh`, then `expiring`           | Press → `signing`. Cut-off reached → `expired`. "Change amount" → `amount`                                                                                                             |
| `expired`               | Old preview marked expired, no sign button, "Get a new quote"              | Press → `connecting`                                                                                                                                                                   |
| `signing`               | "Waiting for Freighter", preview still visible                             | Signed before `maxTime` → `submitting`. Explicit refusal, or the wallet was never asked → `quoted`, or `expired` past the cut-off. `maxTime`, or an unclear wallet error → `resolving` |
| `resolving`             | One of the messages below                                                  | A final answer → `expired`, `paid` or `failed`. None → `unknown`                                                                                                                       |
| `submitting`            | "Sending payment"                                                          | The answer, see "Submission answers"                                                                                                                                                   |
| `confirming`            | "Waiting for the network"                                                  | `SUCCESS` → `paid`. `FAILED` → `failed`. `EXPIRED` → `expired`. None → `unknown`                                                                                                       |
| `refused`               | The reason at once, then "Making sure it can't be paid…"                   | As `confirming`; the reason stays on the page                                                                                                                                          |
| `unknown`               | Hash, explorer link, "Check status", "Don't pay again until this is known" | "Check status" → `confirming`                                                                                                                                                          |
| `paid`                  | Success icon, one-line result, amount, recipient, hash, explorer link      | "Make another payment" → `amount`, field empty                                                                                                                                         |
| `failed`                | "The payment failed. No XLM was swapped and no USDC was paid.", hash       | "Get a new quote" → `connecting`                                                                                                                                                       |

`resolving` says only what is known:

| Entered because                                  | Message                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------ |
| `maxTime` passed while the wallet was open       | "This quote expired. Paiflow sent nothing. Making sure it can't be paid…"      |
| The wallet gave no clear answer before `maxTime` | "We couldn't tell whether your wallet signed. Paiflow sent nothing. Checking…" |
| A reload found a record still in `signing`       | The same as the row above                                                      |

A reload that finds a `submitted` record goes to `confirming`, because that payment may have been sent.

- One button starts a quote. It says "Get quote" when a wallet is saved, and "Connect wallet and get
  quote" when none is.
- **There is no "Confirm amount" step.** The press uses the amount in the field, so an "unconfirmed
  amount" cannot occur here. An invalid amount shows its own message. `?amount=` fills the field and
  never starts a quote.
- Messages that matter stay on the page. A toast can vanish while the payer is in the wallet app, so
  the one for a confirmed payment only repeats what the page says.

### Connection and lock

**A connection serves one signing attempt.** Ending a wallet wait aborts the signal the connection was
built with, and the connection is dead after that (`wallet-connect-connection.ts:71-75`,
`selected-wallet-connection.ts:202-205`). Lantern also ends its own after a refusal
(`lantern-wallet.ts:292-294`). So:

- the first attempt uses the connection made for the quote;
- after any attempt, the screen drops the connection. The next press connects again before anything is
  saved, normally through the saved wallet with no choice to make;
- when the quote is still valid, that connection must be the quote's payer:
  `connectSelectedWallet(…, { required: payer })`, or the same comparison after Lantern's
  `getAddress()`. Another account gets a message and no signing request.

**The deployment's lock** (`withContractCallLock()`) is held only while something can change the record:

| State                                                                               | Lock                                                     |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `amount`, `connecting`, `quoting`, `quoted`, `expired`, `unknown`, `paid`, `failed` | Not held                                                 |
| `signing` to the end of `confirming` or `refused`                                   | Held by that attempt. The abort at `maxTime` releases it |
| `resolving`, and `confirming` after a reload or "Check status"                      | Taken again for the check                                |

If another tab holds the lock, the page says so and asks for nothing.

### The app's prepare response

`POST /api/deployments/:id/protected-swap/prepare` keeps its four fields and adds two:

```jsonc
{
  "data": {
    "xdr": "AAAA…",
    "networkPassphrase": "Test SDF Network ; September 2015",
    "network": "testnet",
    "expiresAt": "2026-12-28T09:00:50.000Z", // maxTime
    "serverTime": "2026-12-28T08:59:59.412Z", // when this request arrived
    "terms": {
      "amountStroops": "1000000000", // intent.amountStroops
      "estimatedOutStroops": "100000000", // intent.quote.amountOutStroops
      "minOutStroops": "99000000", // intent.minOutStroops
      "expiresAtLedger": 1234567, // intent.expiresAtLedger
      "recipient": {
        "address": "G…", // intent.pay.recipient
        "setting": { "mode": "percentage", "percentageBps": 5000 },
        "minimumStroops": "49500000", // recipientMinimum()
        "remainder": "always", // "none" | "possible" | "always"
      },
      "contracts": {
        "trigger": "C…",
        "swapper": "C…",
        "pay": "C…",
        "asset": "C…",
        "assetOut": "C…",
      },
    },
  },
}
```

`setting` is one of `{ mode: "full" }`, `{ mode: "percentage", percentageBps }` or
`{ mode: "fixed", amountStroops }`. "Full" is stored as 10,000 bps.

- `serverTime` is read first thing in the route handler, before any work.
- `swapPaymentTerms(intent: SwapIntent)` in `lib/swap-payments/terms.ts` builds `terms` from the
  stored intent, and nothing is quoted again. The body gets a Zod schema in
  `lib/swap-payments/schema.ts`, which the page uses to parse it.
- **The partner API's response does not change.** `prepareSwapPayment()` serves both paths
  (`app/api/v1/deployments/[id]/execute/route.ts:97`), and SDK 0.3.0 refuses an `intent`, `txHash` or
  `walletAddress` without a policy-v1 `execution`. The service therefore returns
  `{ prepared, intent }`. The API route returns `prepared` alone, and the app route adds the two
  fields.
- The page computes the hash itself from `xdr`, as `signWithRecovery()` does.

### The recipient's minimum

```ts
/** What the Pay step sends its recipient when the swap delivers `outStroops`. */
export function recipientMinimum(
  pay: Pick<SwapIntent["pay"], "amountStroops" | "percentageBps">,
  outStroops: string,
): string;
```

It mirrors `execute_payment` (`contracts/actions/payer/src/lib.rs:417-446`), in `bigint`:

| Setting                | Result at `min_out`                                                       | USDC left in the Pay contract                                    |
| ---------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Full (10,000 bps)      | `min_out`                                                                 | `none`                                                           |
| Percentage, under 100% | `min_out × bps / 10,000`, rounded down (`contracts/payment-math.rs:3-11`) | `always`                                                         |
| Fixed                  | The smaller of the fixed amount and `min_out`                             | `always` if `min_out` is above the fixed amount, else `possible` |

Each result never falls when the output rises, so its value at `min_out` is a true minimum. USDC stays
because Pay is the last step on this path (D2 decision 12), and only the Pay contract's admin can take
it out. The page says so for `possible` and `always`.

### Countdown and signing cut-off

The countdown runs to `maxTime` (`expiresAt`). That is the earlier of the two limits: D2 sets it
before the ledger in which the contract would refuse the payment.

```
before sending prepare: perfAtSend = performance.now(), dateAtSend = Date.now()

elapsed   = max(performance.now() − perfAtSend, Date.now() − dateAtSend)
remaining = expiresAt − serverTime − elapsed
```

- **Both clocks are read before prepare is sent.** The request leaves the page before the server reads
  `serverTime`, so the countdown can only run early, by the time the request took to arrive. A response
  handled minutes late, on a page the phone had suspended, shows as expired.
- **Two clocks,** because `performance.now()` can pause while a phone sleeps and the user can change
  `Date.now()`. The larger one wins. Only setting the clock back during such a pause could fool both,
  and then the server and the network still refuse the payment.
- `remaining ≤ 0` counts as expired, as on the server (`lib/api/v1/control-submission.ts:63`).

| Constant (`lib/swap-payments/terms.ts`) | Value | Why                                                                                                         |
| --------------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------- |
| `SWAP_EXPIRING_SECONDS`                 | 15    | The preview turns to `expiring`. Enough for a desktop signature, and a warning on a phone.                  |
| `SWAP_SIGN_CUTOFF_SECONDS`              | 5     | `expired` starts here and signing is blocked. It covers the last account read, below, and about one ledger. |

**The clock is checked four times:**

1. on every tick and when the page becomes visible, to change the state;
2. when "Approve and sign" is pressed;
3. **in the `save` step of `signWithRecovery()`**, just before the record is written. The press is not
   enough: a reconnect, an import and `confirmAccount()` run after it
   (`lib/wallet-signing-recovery.ts:70-84`). Throwing in `save` leaves no record, and the wallet is not
   asked. It must not go in `check`, which also runs after the wallet has answered.

4. **in `beforeRequest`**, an optional hook that every connection calls after its last account read,
   in the same task that hands over the request. Here the limit is `maxTime`, not the cut-off. The
   abort at `maxTime` (next section) is not enough: it depends on a timer or on `visibilitychange`,
   and a read answered as a paused page resumes can come first. The hook throws through
   `walletNeverAsked()`, so the record is released. No other screen passes it.

After `save`, the wallet's account is read once more before it is asked to sign:

- **Browser extension:** at most 5 s (`ACCOUNT_READ_TIMEOUT_MS` in `selected-wallet-connection.ts`).
  The cut-off is no shorter than that read. If either number changes, the cut-off must stay the larger.
  Lantern's extension module then reads the account again, and calls the hook after that read.
- **Lantern's frame:** no fixed limit, because Lantern may wait for the user to unlock it
  (`lantern-wallet.ts:119-125`).
- **Both** also check the attempt's signal, so the abort at `maxTime` stops the request if the read is
  still running. Aborting Lantern during a read can require a page reload (`lantern-wallet.ts:98-99`),
  and the page shows Lantern's own message for it.
- **Phone wallet:** there is no second read. The hook runs just before the request goes to
  WalletConnect, but the relay may deliver it later.
- **What the hook cannot see:** after it, the wallet kit's Freighter module checks once more that the
  extension is there. That is immediate when `window.freighter` is set, and a message to the extension
  otherwise. Paiflow has no way in there, so a page paused in that short exchange could still pass on
  an expired quote. Its signature is never submitted, and the server and the network refuse the payment.

`useQuoteCountdown()` (`lib/hooks/use-quote-countdown.ts`) is for display and changes the state; it
replaces none of checks 2 to 4. It shows whole seconds that are still left at the end of the second
they are shown for, so never more than the real time. It looks again when the page becomes visible.
Between the cut-off and `maxTime` a wallet that already has the request may still answer, so `signing`
keeps counting as `expiring`. The countdown sits with the main button, which stays in view in `quoted`
and `expired`. Each state has its own icon and words as well as its color, and nothing is animated.

The countdown is announced to screen readers at `expiring` and `expired`, not every second. When a
quote expires by itself, focus moves to the heading only if the focused element is gone. #1397's
phone timing may change these values, and `SWAP_VALIDITY_SECONDS` with them (owner decision 2).

### At `maxTime` with the wallet open

Paiflow cannot withdraw a request that a wallet already shows, and the payer may still approve it there.
At `maxTime`, or on the first tick or return to the page after it:

1. the page aborts the attempt. This closes the phone dialog, so it no longer offers to open the wallet;
2. the record stays, the lock is released, and the state is `resolving`;
3. a signature that arrives later is never submitted: `signWithRecovery()` checks the signal before it
   returns one, and a late refusal can no longer touch the record
   (`lib/wallet-signing-recovery.ts:90-100`).

Waiting on the wallet is raced against the abort, as `withAttempt()` does in `trigger-button.tsx`,
because an extension may never answer. A signature that arrives before `maxTime` is submitted, even
after the cut-off; `remaining` is read again just before sending. Behind the page, the server refuses a
late first send and the network never accepts a transaction past its time bounds.

### When the payer may pay again

The pending record is written just before the wallet is asked and holds only a hash. **One rule: it is
released by a final answer about its own hash, or when the wallet certainly did not sign.**

- **Final answer:** `SUCCESS`, `FAILED` or `EXPIRED`, from `tx-status` or from `submit` (where an expired
  payment is `REJECTED` with code `EXPIRED`). Both routes give these only on proof from the ledger.
- **Certainly not signed:** the wallet's explicit refusal (`isExplicitSigningRejection()`), or the
  wallet was never asked (`walletNeverAsked()`).

Nothing else releases it: not the countdown, a refusal from our server, `RPC_REJECTED` or a timeout.
While a record exists, "Get a new quote" is disabled, so a new quote does not run down behind it. A
quote that never reached the wallet has no record, and can be replaced at once.

In `resolving` and `confirming` the page asks `tx-status` every 2 s. The proof needs a ledger that closed
after `maxTime`, so it normally comes within about 10 s of it.

`pollTxStatus()` gives up after 60 s (`lib/tx-status-poll.ts:5`), which is close to the 50 s validity
plus that wait. It gets an optional time budget, with today's value as the default, and this screen
passes the time left until `maxTime` plus 30 s, and never less than 60 s. A longer validity then needs no
second change.

### `tx-status` for swap payments

When RPC says `NOT_FOUND`, the route also looks for a `WalletControlIntent` with this `txHash` (unique),
this deployment and network, and action `swap.execute`:

| Intent state          | Answer                                                                                                                                  |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `SUCCESS` or `FAILED` | The stored result, when it has a valid ledger (`retainedControlFinality()`, `lib/deployments/control-finality.ts:9`)                    |
| `EXPIRED`             | `EXPIRED`, with no further RPC call                                                                                                     |
| `PREPARED`            | `EXPIRED` only if `lookUpExpiry()` proves it from the intent's `maxTime` and `preparationLedger` (`lib/stellar/allowance-status.ts:65`) |
| `SUBMITTING` (sent)   | The same proof. A closed ledger past `maxTime` with full history rules out a sent payment too                                           |

- **Stored states can be trusted.** `SUCCESS` and `FAILED` are written only by `projectControlFinality()`
  (`lib/deployments/control-finality.ts:105-168`), which refuses a result without a valid ledger and any
  conflicting evidence. `EXPIRED` is written only after the proof (`lib/api/v1/control-intent.ts:342-353`).
  Without this, a payer who returns after RPC's history has moved on would stay blocked.
- `SUBMITTING` is included on purpose. RPC can refuse a payment after our claim (`RPC_REJECTED`), which
  is not proof by itself, and without this the payer would stay blocked.
- These lookups write nothing: the expiry cron still closes the intent. The route's existing bookkeeping
  for a result found on RPC does not change.
- A failed or partial lookup answers `PENDING`, as today.

### Submission answers

The page posts to `protected-swap/submit?wait=false` and reads the answer. The route waits for the
result by default, and the page follows `tx-status` itself. The old screen ignores
it (`trigger-button.tsx:733-737`). The record is already marked `submitted`. `SUCCESS`, `FAILED` and
`EXPIRED` are final and release it. Every other row then follows `tx-status`.

| Answer                                              | State        | Message                                                                                            |
| --------------------------------------------------- | ------------ | -------------------------------------------------------------------------------------------------- |
| `SUCCESS`                                           | `paid`       | The result                                                                                         |
| `FAILED`                                            | `failed`     | The failure                                                                                        |
| `PENDING`                                           | `confirming` | "Waiting for the network"                                                                          |
| `UNKNOWN`                                           | `confirming` | "We couldn't tell whether the network received this payment. Don't pay again until this is known." |
| `REJECTED`, `RPC_REJECTED`                          | `refused`    | "The network didn't accept this payment." Not proof, so the record stays.                          |
| `REJECTED`, `EXPIRED`                               | `expired`    | "This quote expired before it was paid."                                                           |
| 422 or 409                                          | `refused`    | The server's message, which names the failed check                                                 |
| 429, 5xx, an unreadable answer, or no answer at all | `confirming` | "We couldn't confirm that the payment was sent. Checking the network."                             |

The page never sends the same signature twice. If a payment was not sent, its proof of expiry arrives
shortly after `maxTime` and the payer starts again.

### Reload and return on a phone

- **Reload during connecting or while a quote is shown:** the wallet has not been asked to sign, so
  there is nothing to recover. The amount is restored and the payer presses the button again. A
  finished connection is reused through the saved wallet.
- **A reload during the first pairing** needs a new approval in the wallet. The builder, deploy and
  policy payment screens already work this way. The old screen resumes that pairing
  (`trigger-button.tsx:1077`), but by going straight to signing, which cannot be allowed here.
- **Reload while signing or later:** the record is found on load and followed to its end.

A record has no amounts, so the page keeps a display-only summary in `sessionStorage`, under
`paiflow_swap_payment:<deploymentId>:<network>`: the typed amount, and once there is a quote its hash,
`terms` and last final result. It is parsed with Zod, used for a payment only when its hash matches,
and never decides whether the payer may pay. Without it the page shows the hash alone. It also keeps
`paid` on the page after a reload, until "Make another payment". No signed or unsigned transaction is ever stored.

### Re-quote and price change

A new quote is a new prepare for the same amount, started by the payer. It is never automatic: every
prepare stores an intent, and the limits per IP address are 12 a minute per deployment and 30 overall
(`lib/swap-payments/app-request.ts:15-23`). A `429` says that too many quotes were requested from the
payer's network, and how long to wait.

The page keeps one prepared transaction. A new quote replaces it, so the old one cannot be signed from
the page. A new quote always needs a new approval.

```ts
type QuoteChange = { direction: "up" | "down" | "same"; differenceStroops: string };
export function compareQuotes(previousStroops: string, nextStroops: string): QuoteChange;
```

It runs on the estimate and on the recipient's minimum. The baseline is the last quote shown for the
same amount; changing the amount clears it, and so does "Make another payment". This tab's summary
keeps it through a reload. Up and down are shown in words and a sign as well as color,
and an unchanged price says so.

### After the first tests (#1398)

Owner decisions of 2026-12-29, after a desktop test and a phone check of #1397's screen:

- **Can't-pay messages.** Both prepare routes share `prepareFailure()`, whose text is for API
  developers. The app route uses `payerPrepareFailure()` (`lib/swap-payments/payer-prepare-error.ts`):
  the same codes, in words for the payer. The partner API's text does not change.
- **Wrong network.** `connectSelectedWallet()` reads an extension's network on the first connection
  too, on every screen, and does not save a wallet that is on another one.
- **Refused connection.** The same function says that the wallet didn't accept the connection, in place
  of the wallet kit's own text.
- **Account changed.** The shared message says "Connect again", and this screen has no such button. It
  names the quote's account instead, and offers only what is on the screen. The same goes for a
  connection that ended and for an extension that didn't confirm its account.
- **Confirmed payment.** A large success icon, one line with what was paid and the recipient's
  guaranteed minimum, and a toast. The toast comes from the final answer itself, so a reload of a paid
  page does not repeat it.
- **Freighter shows nothing.** Freighter's app handles one signing request at a time and queues later
  ones with no message. While its signature is awaited over WalletConnect, the page and the dialog that
  covers it say to close Freighter completely, open it again and get a new quote. The dialog gets this
  text from the screen (`signingNote`), so no other screen shows it. If the time limit passes with no
  answer, the advice stays in `resolving` and in the `expired` that follows, until the payer gets a
  new quote or changes the amount: someone stuck in the app often comes back after 50 seconds. Any
  answer removes it, also a late one, and it never shows for a quote the wallet was not asked about. A
  reload loses it. **It is advice only:** the record
  is still released only by the one rule in "When the payer may pay again".

### Old routes (#1399)

`trigger` refuses `candidate` and `refused` deployments. `submit-trigger` refuses a first send for them
and still reports a `deposit` that was already submitted, as `refuseDeposit()` does
(`lib/swap-payments/service.ts:321-331`).

An old page left open shows the refusal from `trigger`. It ignores the answer of `submit-trigger`, so a
payer who had already signed there sees "That request expired and never went through" once that is
proven. That message is true, but the refusal itself is not shown.

### Merging and release

`develop` stays usable after each merge, and staging gets #1397, #1398 and #1399 together.

| After | `develop` does this                                                                                                                                 |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| #1396 | Nothing changes on the page. The response has more fields, and `tx-status` can answer `EXPIRED` for swaps.                                          |
| #1397 | The page uses the protected path **with every safety rule in the table below**. It shows the expiry time, and "Get a new quote" with no comparison. |
| #1398 | Adds the countdown, the `expiring` and `expired` looks, and the price comparison.                                                                   |
| #1399 | Closes the old routes for these deployments. Before this they still work, but no Paiflow page calls them for a protected flow.                      |

### Which issue owns each safety rule

The issue that adds a rule also tests it.

| Rule                                                                             | Issue                          |
| -------------------------------------------------------------------------------- | ------------------------------ |
| `serverTime` is read when the request arrives; `terms` equal the stored intent   | #1396                          |
| `tx-status` answers a swap payment only from a stored result or the ledger proof | #1396                          |
| Nothing is signed before approval                                                | #1397                          |
| Time is counted from before prepare is sent, including a response handled late   | #1397                          |
| The cut-off is checked at the press and in `save`                                | #1397                          |
| The time limit is checked in `beforeRequest`, just before the wallet is asked    | #1397                          |
| The attempt is aborted at `maxTime`, and a late signature is never submitted     | #1397                          |
| One connection for each attempt, and the same payer for the same quote           | #1397                          |
| The record is released only by the one rule above                                | #1397                          |
| The state changes by itself at the cut-off: countdown, `expiring`, `expired`     | #1398                          |
| A re-quote replaces the old transaction and needs a new approval                 | #1397; the comparison is #1398 |
| The old routes refuse a plain `deposit`                                          | #1399                          |

### What D4 inherits

- `swapPaymentTerms()` and `recipientMinimum()` can serve the API's quote response.
- `prepareSwapTransaction()` already takes `minOutStroops` and `expiresAtLedger`
  (`lib/swap-payments/preparation.ts:24-28`), and a minimum above the floor already passes.
- **A caller-set expiry does not work yet, and D3 does not change that.** The verifier refuses anything
  but the quote's ledger + 12 (`lib/swap-payments/verifier.ts:119-120`), `maxTime` does not follow the
  ledger, and storage refuses more than 60 s (`lib/swap-payments/persistence.ts:15`). D4 has to choose
  the allowed range and change all three.

## Open questions

None for the owner. The phone timing check (owner decision 2) may change the constants above.

## Verification

- **#1396:** terms, stored intent and decoded transaction agree for full, percentage and fixed Pay;
  rounding cases; `serverTime` is read before the quote; the partner response has the same four
  fields; each row of the `tx-status` table.
- **#1397:** the wallet is not called before approval; previewed values equal the transaction given to
  the wallet, against the real prepare route with RPC mocked (SOW §6.3, 100%). An expired quote is never
  given to the wallet (SOW §6.3, 0 signable): a press after the cut-off, a slow account check after the
  press, a page paused during the last account read, a prepare response handled minutes late, a
  resumed page, and a clock wrong in either direction.
  At `maxTime` the dialog closes and a late signature is not submitted. After an expiry in the wallet and
  after a Lantern refusal, the next attempt reconnects and can sign. Each submission answer; each release
  case; reload in each state; the trustline warning; other flows unchanged.
- **#1398:** the state changes at the cut-off with no press, for the button and the keyboard; price up,
  down and unchanged; the old quote cannot be signed after a re-quote; each decision in "After the
  first tests", with the partner API's exact text.
- **#1399:** both old routes refuse, `sendTransaction` is never called, and an earlier `deposit` still
  reports its result.
- **On testnet (#1400):** two payments through the page, and a screenshot of each SOW state.
